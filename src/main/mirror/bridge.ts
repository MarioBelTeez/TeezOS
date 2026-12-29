import type { UiEvent } from "../claude/events.ts";
import { EMPTY_CHAT, type ChatView } from "../../renderer/chat/reduce.ts";
import {
	foldMirror,
	MIRROR_MAX_CHATS,
	mirrorTitle,
	type MirrorAgent,
	type MirrorChatLinks,
	type MirrorCommand,
	type MirrorEvent,
	type MirrorRole,
	type MirrorSnapshot,
	type MirrorUpdate,
	type MirrorUsage,
} from "../../shared/mirror.ts";

/**
 * The PC end of the phone mirror: a running copy of every open chat, folded
 * from the same events the window gets, so the phone can be sent a whole chat
 * the moment it connects (the window's own state lives in the renderer, out
 * of the main process's reach). Every change is passed to the update
 * listeners as it happens; the client sends them on when it is connected.
 *
 * Always on, whether mirroring is or not: a chat opened before mirroring was
 * turned on still has its history when the phone connects. It costs one
 * reducer call per event.
 */

export type MirrorChatMeta = {
	readonly agent: MirrorAgent;
	readonly workspace: string;
	readonly model: () => string;
	/** The chat's Orchestrator role and, for a worker, its Lead right now (a Lead that switches AI hands its workers on). */
	readonly links?: () => { readonly role?: MirrorRole; readonly leadId?: string | null };
};

type AgentRunEvent = Extract<UiEvent, { kind: "agent-run" }>;
type AgentRunStepEvent = Extract<UiEvent, { kind: "agent-run-step" }>;
/** The newest thing a run did, and the end of that once it is over. */
type LastStep = { readonly start: AgentRunStepEvent; readonly end: AgentRunStepEvent | null };
/** A step is kept to be named, not to be shown whole. */
const STEP_CHARS = 500;
/** A chat keeps the state of its newest agent runs, and of those that still work. */
const MAX_RUNS = 200;

/** `sent`: the model, role and Lead the phone server last heard, as one key. `runs`: the agents it started by command, as last told. `steps`: what each did last. */
type Entry = { readonly meta: MirrorChatMeta; view: ChatView; title: string; updatedAt: number; sent: string; readonly runs: Map<string, AgentRunEvent>; readonly steps: Map<string, LastStep> };

const linksKey = (links: MirrorChatLinks): string => `${links.model}\n${links.role ?? ""}\n${links.leadId ?? ""}`;

export class MirrorBridge {
	readonly #chats = new Map<string, Entry>();
	readonly #listeners = new Set<(update: MirrorUpdate) => void>();
	#handler: ((command: MirrorCommand) => void) | null = null;
	#usageSource: (() => Promise<MirrorUsage | null>) | null = null;

	constructor(readonly now: () => number = Date.now) {}

	opened(chatId: string, meta: MirrorChatMeta): void {
		if (this.#chats.size >= MIRROR_MAX_CHATS) this.#dropOldest();
		const entry: Entry = { meta, view: EMPTY_CHAT, title: "New chat", updatedAt: this.now(), sent: "", runs: new Map(), steps: new Map() };
		this.#chats.set(chatId, entry);
		const chat = this.#snapshot(chatId)!;
		entry.sent = linksKey(chat);
		this.#emit({ type: "open", chat });
	}

	/**
	 * Tells the phone server a chat's model, role or Lead changed, when one did.
	 * Every event checks this too; it is called directly where they change
	 * without an event (a worker learning its Lead, a Lead handing its workers on).
	 */
	refresh(chatId: string): void {
		const entry = this.#chats.get(chatId);
		if (!entry) return;
		const links = this.#links(entry);
		const key = linksKey(links);
		if (key === entry.sent) return;
		entry.sent = key;
		this.#emit({ type: "info", chatId, ...links });
	}

	refreshAll(): void {
		for (const chatId of this.#chats.keys()) this.refresh(chatId);
	}

	/** Where the plan limits come from (set once, by the chat IPC that reads them). */
	setUsageSource(source: () => Promise<MirrorUsage | null>): void {
		this.#usageSource = source;
	}

	/** The plan limits right now, for the phone; null when nobody set a source or it failed. */
	readUsage(): Promise<MirrorUsage | null> {
		return this.#usageSource ? this.#usageSource().catch(() => null) : Promise.resolve(null);
	}

	event(chatId: string, event: MirrorEvent): void {
		const entry = this.#chats.get(chatId);
		if (!entry) return;
		try {
			entry.view = foldMirror(entry.view, event);
		} catch {
			return;
		}
		if (event.kind === "mirror-user" && entry.title === "New chat") entry.title = mirrorTitle(event.text);
		// An agent the chat started works on by itself: the chat is as old as its own last event.
		if (event.kind === "agent-run") this.#keepRun(entry, event);
		else if (event.kind === "agent-run-step") this.#keepStep(entry, event);
		else if (event.kind !== "agent-effort") entry.updatedAt = this.now();
		// The tree ends them with the turn; one that works on is told again.
		if (event.kind === "turn-cancelled" || (event.kind === "run-error" && event.reason !== "bad-image")) {
			const state = event.kind === "run-error" ? "failed" : "cancelled";
			for (const run of [...entry.runs.values()]) if (run.state === "running") this.#keepRun(entry, { ...run, state });
		}
		this.refresh(chatId);
		this.#emit({ type: "event", chatId, event, title: entry.title, updatedAt: entry.updatedAt });
	}

	closed(chatId: string): void {
		if (this.#chats.delete(chatId)) this.#emit({ type: "closed", chatId });
	}

	#keepRun(entry: Entry, event: AgentRunEvent): void {
		// When it ended is only known now: a phone that hears of it later would count until then.
		const ended = event.state !== "running" && event.durationMs === undefined;
		// Resumed, it starts with nothing done.
		if (event.state === "running" && entry.runs.get(event.runId)?.state !== "running") entry.steps.delete(event.runId);
		entry.runs.delete(event.runId);
		entry.runs.set(event.runId, ended ? { ...event, durationMs: Math.max(0, this.now() - event.startedAt) } : event);
		if (entry.runs.size <= MAX_RUNS) return;
		const oldest = [...entry.runs.values()].find((run) => run.state !== "running") ?? event;
		entry.runs.delete(oldest.runId);
		entry.steps.delete(oldest.runId);
	}

	#keepStep(entry: Entry, event: AgentRunStepEvent): void {
		if (!entry.runs.has(event.runId)) return;
		const { step } = event;
		const last = entry.steps.get(event.runId);
		if (step.type === "tool-end") {
			if (last?.start.step.type === "tool-start" && last.start.step.id === step.id) entry.steps.set(event.runId, { ...last, end: event });
			return;
		}
		const short = (text: string): string => text.slice(0, STEP_CHARS);
		const kept = step.type === "says"
			? { ...step, text: short(step.text) }
			: { ...step, input: Object.fromEntries(Object.entries(step.input).flatMap(([key, value]) => (typeof value === "string" ? [[key, short(value)]] : []))) };
		entry.steps.set(event.runId, { start: { ...event, step: kept }, end: null });
	}

	/**
	 * Each agent run as it stands, with what it did last, for a fresh connection:
	 * a chat's cards do not tell them. Ended ones too, however long ago: the
	 * server may think they run.
	 */
	agentRuns(): MirrorUpdate[] {
		return [...this.#chats].flatMap(([chatId, entry]) =>
			[...entry.runs.values()]
				.flatMap((run) => {
					const last = entry.steps.get(run.runId);
					return [run, ...(last ? [{ ...last.start, again: true as const }] : []), ...(last?.end ? [{ ...last.end, again: true as const }] : [])];
				})
				.map((event): MirrorUpdate => ({ type: "event", chatId, event, title: entry.title, updatedAt: entry.updatedAt })),
		);
	}

	/** Every chat in full, newest first: what a fresh connection is sent. */
	snapshots(): MirrorSnapshot[] {
		return [...this.#chats.keys()].map((id) => this.#snapshot(id)!).sort((a, b) => b.updatedAt - a.updatedAt);
	}

	/** True while any chat has a turn running (the PC is kept awake for it). */
	anyRunning(): boolean {
		for (const entry of this.#chats.values()) if (entry.view.running) return true;
		return false;
	}

	/** True while that approval still waits: the first answer, from either screen, is the one that counts. */
	pendingApproval(chatId: string, requestId: string): boolean {
		const cards = this.#chats.get(chatId)?.view.cards ?? [];
		return cards.some((card) => card.kind === "approval" && card.requestId === requestId && card.decision === "pending");
	}

	onUpdate(listener: (update: MirrorUpdate) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Where the phone's commands are acted on (set once, by the chat IPC that owns the chats). */
	handleCommands(handler: (command: MirrorCommand) => void): void {
		this.#handler = handler;
	}

	/** True when the command reached the chat's handler (the chat is open here). */
	command(command: MirrorCommand): boolean {
		if (!this.#chats.has(command.chatId) || !this.#handler) return false;
		this.#handler(command);
		return true;
	}

	#links(entry: Entry): MirrorChatLinks {
		const links = entry.meta.links?.() ?? {};
		return { model: entry.meta.model(), ...(links.role ? { role: links.role } : {}), ...(links.leadId ? { leadId: links.leadId } : {}) };
	}

	#snapshot(chatId: string): MirrorSnapshot | null {
		const entry = this.#chats.get(chatId);
		if (!entry) return null;
		return {
			id: chatId,
			title: entry.title,
			agent: entry.meta.agent,
			workspace: entry.meta.workspace,
			...this.#links(entry),
			updatedAt: entry.updatedAt,
			cards: entry.view.cards,
			running: entry.view.running,
			sessionId: entry.view.sessionId,
		};
	}

	#dropOldest(): void {
		let oldest: [string, Entry] | null = null;
		for (const pair of this.#chats) if (!oldest || pair[1].updatedAt < oldest[1].updatedAt) oldest = pair;
		if (oldest) this.closed(oldest[0]);
	}

	#emit(update: MirrorUpdate): void {
		for (const listener of this.#listeners) listener(update);
	}
}
