import { HIDE_AFTER_MS } from "../../renderer/agents/tree.ts";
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
/** A chat keeps the state of its newest agent runs. */
const MAX_RUNS = 50;

/** `sent`: the model, role and Lead the phone server last heard, as one key. `runs`: the agents it started by command, as last told. */
type Entry = { readonly meta: MirrorChatMeta; view: ChatView; title: string; updatedAt: number; sent: string; readonly runs: Map<string, { readonly event: AgentRunEvent; readonly at: number }> };

const linksKey = (links: MirrorChatLinks): string => `${links.model}\n${links.role ?? ""}\n${links.leadId ?? ""}`;

export class MirrorBridge {
	readonly #chats = new Map<string, Entry>();
	readonly #listeners = new Set<(update: MirrorUpdate) => void>();
	#handler: ((command: MirrorCommand) => void) | null = null;
	#usageSource: (() => Promise<MirrorUsage | null>) | null = null;

	constructor(readonly now: () => number = Date.now) {}

	opened(chatId: string, meta: MirrorChatMeta): void {
		if (this.#chats.size >= MIRROR_MAX_CHATS) this.#dropOldest();
		const entry: Entry = { meta, view: EMPTY_CHAT, title: "New chat", updatedAt: this.now(), sent: "", runs: new Map() };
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
		else if (event.kind !== "agent-run-step") entry.updatedAt = this.now();
		this.refresh(chatId);
		this.#emit({ type: "event", chatId, event, title: entry.title, updatedAt: entry.updatedAt });
	}

	closed(chatId: string): void {
		if (this.#chats.delete(chatId)) this.#emit({ type: "closed", chatId });
	}

	#keepRun(entry: Entry, event: AgentRunEvent): void {
		entry.runs.delete(event.runId);
		entry.runs.set(event.runId, { event, at: this.now() });
		if (entry.runs.size > MAX_RUNS) entry.runs.delete(entry.runs.keys().next().value as string);
	}

	/** Each agent run as it stands, for a fresh connection: a chat's cards do not tell them. */
	agentRuns(): MirrorUpdate[] {
		const since = this.now() - HIDE_AFTER_MS;
		return [...this.#chats].flatMap(([chatId, entry]) =>
			[...entry.runs.values()]
				.filter((run) => run.event.state === "running" || run.at > since)
				.map((run): MirrorUpdate => ({ type: "event", chatId, event: run.event, title: entry.title, updatedAt: entry.updatedAt })),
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
