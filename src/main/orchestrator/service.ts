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
	type WorkerWorktree,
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
	/** The Lead chat spawning this worker, used to cap worker permissions. */
	readonly lead?: string;
	/** When set, isolate the worker inside a new git worktree checkout. */
	readonly worktree?: boolean | string;
	/** Suggested name/title for worktree slug derivation. */
	readonly title?: string;
};

type MaybePromise<T> = T | Promise<T>;

export type OrchestratorDeps = {
	/** Opens a worker chat with the user's defaults for anything not given. */
	readonly create: (
		options: WorkerCreate,
	) => MaybePromise<
		| {
				readonly chatId: string;
				readonly model: string;
				readonly permission: string;
				readonly effort: string;
				readonly worktree?: WorkerWorktree;
		  }
		| { readonly error: string }
	>;
	readonly send: (chatId: string, text: string) => boolean;
	readonly stop: (chatId: string) => void;
	/** Closes a worker chat and its tab, freeing a worker slot. */
	readonly close?: (chatId: string) => void;
	/** Optional plan-cap check before sending a follow-up to a worker; returns an error message or null. */
	readonly checkCap?: (agent: AgentKind, model: string) => MaybePromise<string | null>;
	readonly workspaces: () => readonly Workspace[];
	/** The workspace a chat runs in, by id. */
	readonly workspaceOf: (chatId: string) => string | undefined;
	readonly providers: () => Promise<Manifest["providers"]>;
	/** Which AIs the user lets the Lead start workers with; all when absent. */
	readonly allowed?: () => Readonly<Record<AgentKind, boolean>>;
	/** The user's own models workers may run on. */
	readonly ownModels?: () => NonNullable<Manifest["ownModels"]>;
	readonly usage: () => Promise<Pick<Manifest, "claudeUsage" | "agyUsage" | "codexUsage">>;
	/** Tells the window a worker opened, so it gets a tab. */
	readonly announce: (spawned: ChatSpawned) => void;
	/** Optional git worktree operations for `--worktree` workers. */
	readonly listWorktrees?: (workspaceId: string) => Promise<string>;
	readonly diffWorktree?: (workspaceId: string, worktreeId: string) => Promise<Result<string>>;
	readonly mergeWorktree?: (workspaceId: string, worktreeId: string, message?: string) => Promise<Result<string>>;
	readonly cleanupWorktree?: (workspaceId: string, worktreeId: string) => Promise<void>;
	readonly newToken?: () => string;
	readonly setTimer?: (fn: () => void, ms: number) => unknown;
	readonly clearTimer?: (handle: unknown) => void;
};

type Worker = {
	readonly id: string;
	/** What the Lead calls it: w1, w2, … (a chat id is 36 characters of tokens on every call). */
	readonly alias: string;
	lead: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly workspaceId: string;
	readonly workspace: string;
	readonly title: string;
	readonly worktree?: WorkerWorktree;
	view: ChatView;
	closed: boolean;
	/** Incremented on every state/reply change so we only send full previews when fresh. */
	version: number;
	/** Last version reported to the Lead with a full preview. */
	seenVersion: number;
	/** True once a closed worker has been reported to the Lead; dropped from list/status after. */
	closedReported: boolean;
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
	readonly #spawning = new Map<string, number>();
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

	/** The Lead a worker chat works for right now; null for a chat that is not a worker, or whose Lead closed. */
	leadOfWorker(chatId: string): string | null {
		const worker = this.#workers.get(chatId);
		return worker && !worker.closed && worker.lead ? worker.lead : null;
	}

	/** Every chat event, so workers' states stay current. */
	event(chatId: string, event: MirrorEvent): void {
		// What an agent the worker started does is not news from the worker: its reply is the same.
		if (event.kind === "agent-run" || event.kind === "agent-run-step" || event.kind === "agent-effort") return;
		const worker = this.#workers.get(chatId);
		if (!worker || worker.closed) return;
		worker.view = foldMirror(worker.view, event);
		worker.version += 1;
		this.#wake();
	}

	/** Transfers all workers owned by `oldChatId` to `newChatId` (e.g. when a Lead switches AI or resumes). */
	adopt(oldChatId: string, newChatId: string): number {
		if (!oldChatId || !newChatId || oldChatId === newChatId) return 0;
		let moved = 0;
		for (const worker of this.#workers.values()) {
			if (worker.lead === oldChatId) {
				worker.lead = newChatId;
				moved += 1;
			}
		}
		if (moved > 0) this.#wake();
		return moved;
	}

	/** A chat closed: a Lead's token stops working and its remaining workers are detached; a worker is marked gone. */
	closed(chatId: string): void {
		for (const [key, entry] of this.#leads) if (entry.chatId === chatId) this.#leads.delete(key);
		for (const worker of this.#workers.values()) {
			if (worker.lead === chatId) worker.lead = "";
		}
		const worker = this.#workers.get(chatId);
		if (worker) {
			worker.closed = true;
			worker.version += 1;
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
			ownModels: this.#deps.ownModels?.() ?? [],
			...usage,
			workspaces: all.map((w) => w.name),
			leadWorkspace: all.find((w) => w.id === workspaceId)?.name ?? "",
			workers: this.list(lead),
		};
	}

	list(lead: string): WorkerInfo[] {
		return [...this.#workers.values()]
			.filter((w) => w.lead === lead && !(w.closed && w.closedReported))
			.map((w) => this.#reportInfo(w));
	}

	async spawn(lead: string, request: SpawnRequest): Promise<Result<WorkerInfo>> {
		// The user's own models run on the codex agent but have their own setting: no plan is used.
		if (request.model?.startsWith("api:")) {
			if (!this.#deps.ownModels?.().some((m) => m.id === request.model)) return fail(403, `${request.model} is not one of the user's models workers may use (teezos status lists them; Settings → Chat decides).`);
		} else if (this.#deps.allowed?.()[request.agent] === false) return fail(403, `The user turned off ${request.agent} workers in Settings → Chat. Use another AI, or ask them.`);
		const open = [...this.#workers.values()].filter((w) => w.lead === lead && !w.closed);
		const inFlight = this.#spawning.get(lead) ?? 0;
		if (open.length + inFlight >= MAX_WORKERS) return fail(429, `${MAX_WORKERS} workers are already open. Close one (teezos close ID) or let the user close its tab.`);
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
		const title = request.title ?? request.task.replace(/\s+/g, " ").slice(0, 60);
		this.#spawning.set(lead, inFlight + 1);
		let made:
			| { readonly chatId: string; readonly model: string; readonly permission: string; readonly effort: string; readonly worktree?: WorkerWorktree }
			| { readonly error: string };
		try {
			made = await this.#deps.create({
				workspaceId: workspace.id,
				agent: request.agent,
				lead,
				title,
				...(request.model ? { model: request.model } : {}),
				...(request.effort ? { effort: request.effort } : {}),
				...(request.worktree !== undefined ? { worktree: request.worktree } : {}),
			});
		} finally {
			const rem = (this.#spawning.get(lead) ?? 1) - 1;
			if (rem <= 0) this.#spawning.delete(lead);
			else this.#spawning.set(lead, rem);
		}
		if ("error" in made) return fail(502, made.error);
		this.#spawned += 1;
		const worker: Worker = {
			id: made.chatId,
			alias: `w${this.#spawned}`,
			lead,
			agent: request.agent,
			model: made.model,
			workspaceId: workspace.id,
			workspace: workspace.name,
			title,
			...(made.worktree ? { worktree: made.worktree } : {}),
			view: EMPTY_CHAT,
			closed: false,
			version: 1,
			seenVersion: 0,
			closedReported: false,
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
			leadChatId: lead,
			...(made.worktree ? { worktree: made.worktree } : {}),
		});
		this.#sendTo(worker, request.task);
		return ok(this.#info(worker));
	}

	async message(lead: string, id: string, text: string): Promise<Result<WorkerInfo>> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		if (worker.value.closed) return fail(410, "That worker's tab was closed.");
		if (this.#deps.checkCap) {
			const capError = await this.#deps.checkCap(worker.value.agent, worker.value.model);
			if (capError) return fail(429, capError);
		}
		if (worker.value.closed) return fail(410, "That worker's tab was closed.");
		if (!this.#sendTo(worker.value, text)) return fail(410, "That worker is no longer running.");
		return ok(this.#info(worker.value));
	}

	read(lead: string, id: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		worker.value.seenVersion = worker.value.version;
		if (worker.value.closed) worker.value.closedReported = true;
		return ok(this.#info(worker.value));
	}

	stop(lead: string, id: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		this.#deps.stop(worker.value.id);
		return ok(this.#info(worker.value));
	}

	close(lead: string, id: string): Result<WorkerInfo> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		if (!worker.value.closed) {
			worker.value.closed = true;
			worker.value.version += 1;
			this.#deps.close?.(worker.value.id);
			if (worker.value.worktree) {
				void this.#deps.cleanupWorktree?.(worker.value.workspaceId, worker.value.worktree.id);
			}
			this.#wake();
		}
		worker.value.closedReported = true;
		return ok(this.#info(worker.value));
	}

	async worktrees(lead: string): Promise<Result<string>> {
		const workspaceId = this.#deps.workspaceOf(lead);
		if (!workspaceId) return fail(409, "Your workspace is gone.");
		if (!this.#deps.listWorktrees) return ok("No worktrees.");
		return ok(await this.#deps.listWorktrees(workspaceId));
	}

	async diff(lead: string, id: string): Promise<Result<string>> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		if (!worker.value.worktree) return fail(400, `${worker.value.alias} is not running in an isolated worktree (spawn with --worktree).`);
		if (!this.#deps.diffWorktree) return fail(501, "Worktree diffs are not configured.");
		return this.#deps.diffWorktree(worker.value.workspaceId, worker.value.worktree.id);
	}

	async merge(lead: string, id: string, message?: string): Promise<Result<string>> {
		const worker = this.#own(lead, id);
		if (!worker.ok) return worker;
		if (!worker.value.worktree) return fail(400, `${worker.value.alias} is not running in an isolated worktree (spawn with --worktree).`);
		if (!this.#deps.mergeWorktree) return fail(501, "Worktree merges are not configured.");
		return this.#deps.mergeWorktree(worker.value.workspaceId, worker.value.worktree.id, message);
	}

	/**
	 * Resolves once one of the workers asked about (all of the Lead's when none
	 * are named) has settled (or, when the only unsettled workers are waiting
	 * for approval, once one changes state), or after `timeoutMs`, or when
	 * `signal` aborts.
	 */
	wait(lead: string, ids: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<Result<WorkerInfo[]>> {
		const named: Worker[] = [];
		for (const id of ids) {
			const owned = this.#own(lead, id);
			if (!owned.ok) return Promise.resolve(owned);
			named.push(owned.value);
		}
		if (signal?.aborted) return Promise.resolve(ok([]));
		const rawWatched = (): Worker[] =>
			named.length > 0 ? named : [...this.#workers.values()].filter((w) => w.lead === lead && !(w.closed && w.closedReported));
		const snapshot = (): { readonly worker: Worker; readonly info: WorkerInfo }[] =>
			rawWatched().map((worker) => ({ worker, info: this.#info(worker) }));
		const initial = snapshot();
		const workingAtStart = new Set(initial.filter((x) => x.info.state === "working").map((x) => x.worker.id));
		const waitingAtStart = new Set(initial.filter((x) => x.info.state === "waiting").map((x) => x.worker.id));
		if (workingAtStart.size === 0 && waitingAtStart.size === 0) {
			return Promise.resolve(ok(rawWatched().map((w) => this.#reportInfo(w))));
		}
		const done = (): boolean => {
			const cur = snapshot();
			// Nothing left to wait for: answer at once rather than sit out the timeout.
			if (cur.length === 0 || cur.every((x) => x.info.state === "closed")) return true;
			if (workingAtStart.size > 0) return cur.some((x) => workingAtStart.has(x.worker.id) && isSettled(x.info));
			return cur.some((x) => waitingAtStart.has(x.worker.id) && x.info.state !== "waiting");
		};
		const setTimer = this.#deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
		const clearTimer = this.#deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
		return new Promise((resolve) => {
			let finished = false;
			const cleanup = (): void => {
				this.#waiters.delete(check);
				clearTimer(timer);
				signal?.removeEventListener("abort", onAbort);
			};
			const finish = (): void => {
				if (finished) return;
				finished = true;
				cleanup();
				resolve(ok(rawWatched().map((w) => this.#reportInfo(w))));
			};
			const onAbort = (): void => {
				if (finished) return;
				finished = true;
				cleanup();
				resolve(ok([]));
			};
			const check = (): void => {
				if (done()) finish();
			};
			const timer = setTimer(finish, timeoutMs);
			signal?.addEventListener("abort", onAbort, { once: true });
			this.#waiters.add(check);
		});
	}

	#sendTo(worker: Worker, text: string): boolean {
		// Folded first, as the window does: the reply that follows lands after it.
		worker.view = foldMirror(worker.view, { kind: "mirror-user", text });
		worker.version += 1;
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

	/** Info formatted for list/status/wait: full preview only when newly settled, compact otherwise. */
	#reportInfo(w: Worker): WorkerInfo {
		const info = this.#info(w);
		if (w.closed) w.closedReported = true;
		if (isSettled(info)) {
			if (w.version > w.seenVersion) {
				w.seenVersion = w.version;
				return info;
			}
			return { ...info, compact: true };
		}
		return info;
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
			...(w.worktree ? { worktree: w.worktree } : {}),
			...(error ? { error } : {}),
			...(waitingOn.length > 0 ? { asking: waitingOn } : {}),
		};
	}

	#wake(): void {
		for (const check of [...this.#waiters]) check();
	}
}
