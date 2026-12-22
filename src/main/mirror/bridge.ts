import { EMPTY_CHAT, type ChatView } from "../../renderer/chat/reduce.ts";
import {
	foldMirror,
	MIRROR_MAX_CHATS,
	mirrorTitle,
	type MirrorAgent,
	type MirrorCommand,
	type MirrorEvent,
	type MirrorSnapshot,
	type MirrorUpdate,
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
};

type Entry = { readonly meta: MirrorChatMeta; view: ChatView; title: string; updatedAt: number };

export class MirrorBridge {
	readonly #chats = new Map<string, Entry>();
	readonly #listeners = new Set<(update: MirrorUpdate) => void>();
	#handler: ((command: MirrorCommand) => void) | null = null;

	constructor(readonly now: () => number = Date.now) {}

	opened(chatId: string, meta: MirrorChatMeta): void {
		if (this.#chats.size >= MIRROR_MAX_CHATS) this.#dropOldest();
		this.#chats.set(chatId, { meta, view: EMPTY_CHAT, title: "New chat", updatedAt: this.now() });
		this.#emit({ type: "open", chat: this.#snapshot(chatId)! });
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
		entry.updatedAt = this.now();
		this.#emit({ type: "event", chatId, event, title: entry.title, updatedAt: entry.updatedAt });
	}

	closed(chatId: string): void {
		if (this.#chats.delete(chatId)) this.#emit({ type: "closed", chatId });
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

	#snapshot(chatId: string): MirrorSnapshot | null {
		const entry = this.#chats.get(chatId);
		if (!entry) return null;
		return {
			id: chatId,
			title: entry.title,
			agent: entry.meta.agent,
			workspace: entry.meta.workspace,
			model: entry.meta.model(),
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
