import { createHash, randomBytes } from "node:crypto";
import type { AgentKind } from "../agents/registry.ts";
import { EMPTY_CHAT, type ChatView } from "../../renderer/chat/reduce.ts";
import { foldMirror, type MirrorEvent } from "../../shared/mirror.ts";
import {
	MAX_WORKERS,
	asking,
	isSettled,
	lastError,
	lastReply,
	workerState,
	type ChatSpawned,
	type Manifest,
	type SpawnRequest,
	type WorkerInfo,
} from "../../shared/orchestrator.ts";

/**
 * What the Lead can do through `teezos`, checked and carried out. A Lead is
 * known by a token made when its chat opens and handed to its process alone
 * (in its environment); every call names the Lead it comes from, and a Lead
 * only sees and steers the workers it opened itself.
 *
 * Workers are ordinary chats: the window gets a tab for each, the user can
 * read, answer and stop them like any other, and the phone mirror sees them.
 * They run with the user's default permissions for their agent: a Lead cannot
 * hand a worker more freedom than the user gave chats in Settings.
 */

type Workspace = { readonly id: string; readonly name: string };

export type WorkerCreate = {
	readonly workspaceId: string;
	readonly agent: AgentKind;
	readonly model?: string;
	readonly effort?: string;
};

export type OrchestratorDeps = {
	/** Opens a worker chat with the user's defaults for anything not given. */
	readonly create: (options: WorkerCreate) => { readonly chatId: string; readonly model: string; readonly permission: string; readonly effort: string } | { readonly error: string };
	readonly send: (chatId: string, text: string) => boolean;
	readonly stop: (chatId: string) => void;
	readonly workspaces: () => readonly Workspace[];
	/** The workspace a chat runs in, by id. */
	readonly workspaceOf: (chatId: string) => string | undefined;
	readonly providers: () => Promise<Manifest["providers"]>;
	/** Which AIs the user lets the Lead start workers with; all when absent. */
	readonly allowed?: () => Readonly<Record<AgentKind, boolean>>;
	readonly usage: () => Promise<Pick<Manifest, "claudeUsage" | "agyUsage" | "codexUsage">>;
	/** Tells the window a worker opened, so it gets a tab. */
	readonly announce: (spawned: ChatSpawned) => void;
	readonly newToken?: () => string;
	readonly setTimer?: (fn: () => void, ms: number) => unknown;
	readonly clearTimer?: (handle: unknown) => void;
};

type Worker = {
	readonly id: string;
	/** What the Lead calls it: w1, w2, … (a chat id is 36 characters of tokens on every call). */
	readonly alias: string;
	readonly lead: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly workspace: string;
	readonly title: string;
	view: ChatView;
	closed: boolean;
};

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number; readonly error: string };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (status: number, error: string): Result<never> => ({ ok: false, status, error });
const hash = (token: string): string => createHash("sha256").update(token).digest("hex");

export class Orchestrator {
	readonly #deps: OrchestratorDeps;
	/** sha256(token) → its chat (null until the chat has an id), whether it is a Lead, and whether it is the Helper. */
	readonly #leads = new Map<string, { chatId: string | null; readonly lead: boolean; readonly helper: boolean }>();
	readonly #workers = new Map<string, Worker>();
	readonly #waiters = new Set<() => void>();
	#spawned = 0;

	constructor(deps: OrchestratorDeps) {
		this.#deps = deps;
	}

	/** A token for a Lead about to open; bound to its chat with `bindLead`. */
	newLead(): string {
		return this.newToken(true);
	}

	/** A token for a chat about to open: a Lead's may start workers, any chat's may use connections; a Lead's or the Helper's may read the chat in front. */
	newToken(lead: boolean, helper = false): string {
		const token = this.#deps.newToken?.() ?? randomBytes(32).toString("base64url");
		this.#leads.set(hash(token), { chatId: null, lead, helper: helper && !lead });
		return token;
	}

	/** Whether a token may read the chat the user has in front (`teezos chat`): the Helper's and a Lead's. */
	canPeek(token: string): boolean {
		const entry = this.#leads.get(hash(token));
		return Boolean(entry?.chatId && (entry.lead || entry.helper));
	}

	bindLead(token: string, chatId: string): void {
		const entry = this.#leads.get(hash(token));
		if (entry) entry.chatId = chatId;
	}

	/** The Lead a token belongs to; null for anything else (unknown, not a Lead, or its chat not open yet). */
	leadOf(token: string): string | null {
		const entry = this.#leads.get(hash(token));
		return entry?.lead ? entry.chatId : null;
	}

	/** The chat a token belongs to, Lead or not. */
	chatOf(token: string): string | null {
		return this.#leads.get(hash(token))?.chatId ?? null;
	}

	isWorker(chatId: string): boolean {
		return this.#workers.has(chatId);
	}

	/** Every chat event, so workers' states stay current. */
	event(chatId: string, event: MirrorEvent): void {
		const worker = this.#workers.get(chatId);
		if (!worker || worker.closed) return;
		worker.view = foldMirror(worker.view, event);
		this.#wake();
	}

	/** A chat closed: a Lead's token stops working; a worker is marked gone. */
	closed(chatId: string): void {
		for (const [key, entry] of this.#leads) if (entry.chatId === chatId) this.#leads.delete(key);
		const worker = this.#workers.get(chatId);
		if (worker) {
			worker.closed = true;
			this.#wake();
		}
	}

	async status(lead: string): Promise<Manifest> {
		const [listed, usage] = await Promise.all([this.#deps.providers(), this.#deps.usage()]);
		const allowed = this.#deps.allowed?.();
		const providers = allowed ? listed.map((p) => ({ ...p, allowed: allowed[p.id] })) : listed;
		const workspaceId = this.#deps.workspaceOf(lead);
		const all = this.#deps.workspaces();
		return {
			providers,
			...usage,
			workspaces: all.map((w) => w.name),
			leadWorkspace: all.find((w) => w.id === workspaceId)?.name ?? "",
			workers: this.list(lead),
		};
	}

	list(lead: string): WorkerInfo[] {
		return [...this.#workers.values()].filter((w) => w.lead === lead).map((w) => this.#info(w));
	}

	spawn(lead: string, request: SpawnRequest): Result<WorkerInfo> {
		if (this.#deps.allowed?.()[request.agent] === false) return fail(403, `The user turned off ${request.agent} workers in Settings → Chat. Use another AI, or ask them.`);
		const open = [...this.#workers.values()].filter((w) => w.lead === lead && !w.closed);
		if (open.length >= MAX_WORKERS) return fail(429, `${MAX_WORKERS} workers are already open. Stop one (teezos stop ID) or let the user close its tab.`);
		const all = this.#deps.workspaces();
		let workspace: Workspace | undefined;
		if (request.workspace) {
			const wanted = request.workspace.toLowerCase();
			workspace = all.find((w) => w.name.toLowerCase() === wanted);
			if (!workspace) return fail(404, `No workspace named "${request.workspace}". Workspaces: ${all.map((w) => w.name).join(", ")}.`);
		} else {
			const id = this.#deps.workspaceOf(lead);
			workspace = all.find((w) => w.id === id);
			if (!workspace) return fail(409, "Your workspace is gone; name one with --workspace.");
		}
		const made = this.#deps.create({
			workspaceId: workspace.id,
			agent: request.agent,
			...(request.model ? { model: request.model } : {}),
			...(request.effort ? { effort: request.effort } : {}),
		});
		if ("error" in made) return fail(502, made.error);
		const title = request.title ?? request.task.replace(/\s+/g, " ").slice(0, 60);
		this.#spawned += 1;
		const worker: Worker = {
			id: made.chatId,
			alias: `w${this.#spawned}`,
			lead,
			agent: request.agent,
			model: made.model,
			workspace: workspace.name,
			title,
			view: EMPTY_CHAT,
			closed: false,
		};
		this.#workers.set(worker.id, worker);
		this.#deps.announce({
			chatId: worker.id,
			workspaceId: workspace.id,
			agent: request.agent,
			model: made.model,
			permission: made.permission,
			effort: made.effort,
			title,
			task: request.task,
		});
		this.#sendTo(worker, request.task);
		return ok(this.#info(worker));
	}

	message(lead: string, id: string, text: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		if (worker.value.closed) return fail(410, "That worker's tab was closed.");
		if (!this.#sendTo(worker.value, text)) return fail(410, "That worker is no longer running.");
		return ok(this.#info(worker.value));
	}

	read(lead: string, id: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		return worker.ok ? ok(this.#info(worker.value)) : worker;
	}

	stop(lead: string, id: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		this.#deps.stop(worker.value.id);
		return ok(this.#info(worker.value));
	}

	/**
	 * Resolves once one of the workers asked about (all of the Lead's when none
	 * are named) has settled, or after `timeoutMs`; with the states either way.
	 */
	wait(lead: string, ids: readonly string[], timeoutMs: number): Promise<Result<WorkerInfo[]>> {
		const named: Worker[] = [];
		for (const id of ids) {
			const owned = this.#own(lead, id);
			if (!owned.ok) return Promise.resolve(owned);
			named.push(owned.value);
		}
		const watched = (): WorkerInfo[] => (named.length > 0 ? named.map((w) => this.#info(w)) : this.list(lead));
		const settledNow = (): boolean => {
			const workers = watched();
			// Nothing to wait for: answer at once rather than sit out the timeout.
			if (workers.length === 0 || workers.every((w) => w.state === "closed")) return true;
			return workers.some(isSettled);
		};
		const initial = watched();
		// Workers already settled when asked only count if some are still working;
		// otherwise `wait` right after `spawn` would return before anything happened.
		const busyAtStart = new Set(initial.filter((w) => !isSettled(w)).map((w) => w.id));
		if (busyAtStart.size === 0) return Promise.resolve(ok(initial));
		const done = (): boolean => settledNow() && watched().some((w) => busyAtStart.has(w.id) && isSettled(w));
		const setTimer = this.#deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
		const clearTimer = this.#deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
		return new Promise((resolve) => {
			const finish = (): void => {
				this.#waiters.delete(check);
				clearTimer(timer);
				resolve(ok(watched()));
			};
			const check = (): void => {
				if (done()) finish();
			};
			const timer = setTimer(finish, timeoutMs);
			this.#waiters.add(check);
		});
	}

	#sendTo(worker: Worker, text: string): boolean {
		// Folded first, as the window does: the reply that follows lands after it.
		worker.view = foldMirror(worker.view, { kind: "mirror-user", text });
		const sent = this.#deps.send(worker.id, text);
		this.#wake();
		return sent;
	}

	#own(lead: string, id: string): Result<Worker> {
		for (const worker of this.#workers.values()) {
			if (worker.lead === lead && (worker.alias === id || worker.id === id)) return ok(worker);
		}
		return fail(404, `No worker ${id}. teezos list shows yours.`);
	}

	#info(w: Worker): WorkerInfo {
		const state = w.closed ? "closed" : workerState(w.view.cards, w.view.running);
		const error = state === "error" ? lastError(w.view.cards) : undefined;
		const waitingOn = state === "waiting" ? asking(w.view.cards) : [];
		return {
			id: w.alias,
			agent: w.agent,
			model: w.model,
			workspace: w.workspace,
			title: w.title,
			state,
			reply: lastReply(w.view.cards),
			...(error ? { error } : {}),
			...(waitingOn.length > 0 ? { asking: waitingOn } : {}),
		};
	}

	#wake(): void {
		for (const check of [...this.#waiters]) check();
	}
}
