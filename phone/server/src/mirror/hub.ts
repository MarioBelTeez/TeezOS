import type { ChatView } from "../../../../src/renderer/chat/reduce.ts";
import {
	foldMirror,
	isWaiting,
	MIRROR_MAX_CHATS,
	viewFromCards,
	type MirrorChatInfo,
	type MirrorCommand,
	type MirrorEvent,
	type MirrorListItem,
	type MirrorSnapshot,
	type MirrorUpdate,
} from "../../../../src/shared/mirror.ts";
import type { PushPayload } from "../push.ts";

/**
 * The PC's chats, as last reported, and the one connection back to the PC.
 *
 * Holds no chat of its own: every change comes from the PC, including the
 * phone's own messages and approvals, which the PC echoes back once it has
 * acted on them. So the phone never shows something the PC did not do.
 * When the PC drops, the last state stays readable and commands are refused.
 */

/** What a phone watching one chat receives: the chat's events, plus the hub's own signals. */
export type PhoneMirrorEvent =
	| MirrorEvent
	/** The PC sent a fresh copy: read the chat again. */
	| { readonly kind: "mirror-sync" }
	| { readonly kind: "mirror-closed" }
	| { readonly kind: "mirror-offline" };

/** `images`: the connected PC takes pictures from the phone (TeezOS that says so when it connects). */
export type MirrorList = { readonly connected: boolean; readonly images: boolean; readonly chats: readonly MirrorListItem[] };

type Chat = { info: MirrorChatInfo; view: ChatView };
type Pc = { readonly send: (command: MirrorCommand) => void; readonly close: () => void; readonly images?: boolean };

export type MirrorHubDeps = {
	/** A push to the phone; only sent while nobody watches that chat on the phone and the PC is not in use. */
	readonly notify?: (payload: PushPayload) => void;
};

export class MirrorHub {
	readonly #chats = new Map<string, Chat>();
	readonly #watchers = new Map<string, Set<(event: PhoneMirrorEvent) => void>>();
	#pc: Pc | null = null;
	/** True when the PC says nobody is at it (window not focused, or idle). */
	#away = false;

	constructor(readonly deps: MirrorHubDeps = {}) {}

	get connected(): boolean {
		return this.#pc !== null;
	}

	/** The PC's command stream opened. A second one replaces the first. Returns the disconnect. */
	connectPc(pc: Pc): () => void {
		const previous = this.#pc;
		this.#pc = pc;
		if (previous) previous.close();
		return () => {
			if (this.#pc !== pc) return;
			this.#pc = null;
			for (const chatId of this.#chats.keys()) this.#emit(chatId, { kind: "mirror-offline" });
		};
	}

	/** True when a PC is connected and said it takes pictures. */
	get acceptsImages(): boolean {
		return this.#pc?.images === true;
	}

	setAway(away: boolean): void {
		this.#away = away;
	}

	/** Every chat the PC has, in full: replaces whatever was held. */
	sync(chats: readonly MirrorSnapshot[]): void {
		const kept = new Set<string>();
		for (const snapshot of chats.slice(0, MIRROR_MAX_CHATS)) {
			kept.add(snapshot.id);
			this.#open(snapshot);
		}
		for (const chatId of [...this.#chats.keys()]) {
			if (kept.has(chatId)) continue;
			this.#chats.delete(chatId);
			this.#emit(chatId, { kind: "mirror-closed" });
		}
	}

	apply(updates: readonly MirrorUpdate[]): void {
		for (const update of updates) {
			switch (update.type) {
				case "open":
					this.#open(update.chat);
					break;
				case "closed":
					if (this.#chats.delete(update.chatId)) this.#emit(update.chatId, { kind: "mirror-closed" });
					break;
				case "event":
					this.#event(update.chatId, update.event, update.title, update.updatedAt);
					break;
			}
		}
	}

	list(): MirrorList {
		const chats = [...this.#chats.values()]
			.map(({ info, view }): MirrorListItem => ({ ...info, running: view.running, waiting: isWaiting(view.cards) }))
			.sort((a, b) => b.updatedAt - a.updatedAt);
		return { connected: this.connected, images: this.acceptsImages, chats };
	}

	get(chatId: string): (MirrorSnapshot & { readonly connected: boolean; readonly images: boolean }) | null {
		const chat = this.#chats.get(chatId);
		if (!chat) return null;
		return { ...chat.info, cards: chat.view.cards, running: chat.view.running, sessionId: chat.view.sessionId, connected: this.connected, images: this.acceptsImages };
	}

	/** Which agent runs that chat on the PC, or null when the hub does not know it. */
	agentOf(chatId: string): MirrorChatInfo["agent"] | null {
		return this.#chats.get(chatId)?.info.agent ?? null;
	}

	has(chatId: string): boolean {
		return this.#chats.has(chatId);
	}

	/** Whether the phone has this chat open right now. */
	watching(chatId: string): boolean {
		return (this.#watchers.get(chatId)?.size ?? 0) > 0;
	}

	subscribe(chatId: string, listener: (event: PhoneMirrorEvent) => void): () => void {
		let set = this.#watchers.get(chatId);
		if (!set) this.#watchers.set(chatId, (set = new Set()));
		set.add(listener);
		return () => {
			set.delete(listener);
			if (set.size === 0) this.#watchers.delete(chatId);
		};
	}

	/** Passes a phone command to the PC. False when the PC is not connected or the chat is unknown. */
	command(command: MirrorCommand): boolean {
		if (!this.#pc || !this.#chats.has(command.chatId)) return false;
		this.#pc.send(command);
		return true;
	}

	#open(snapshot: MirrorSnapshot): void {
		const { cards, running, sessionId, ...info } = snapshot;
		if (!this.#chats.has(snapshot.id) && this.#chats.size >= MIRROR_MAX_CHATS) this.#dropOldest();
		this.#chats.set(snapshot.id, { info, view: viewFromCards(cards, running, sessionId) });
		this.#emit(snapshot.id, { kind: "mirror-sync" });
	}

	#dropOldest(): void {
		let oldest: Chat | null = null;
		for (const chat of this.#chats.values()) if (!oldest || chat.info.updatedAt < oldest.info.updatedAt) oldest = chat;
		if (oldest) {
			this.#chats.delete(oldest.info.id);
			this.#emit(oldest.info.id, { kind: "mirror-closed" });
		}
	}

	#event(chatId: string, event: MirrorEvent, title: string, updatedAt: number): void {
		const chat = this.#chats.get(chatId);
		// An event for a chat the hub never saw opened: the PC resyncs on its next connect.
		if (!chat) return;
		let view: ChatView;
		try {
			view = foldMirror(chat.view, event);
		} catch {
			// A malformed event is dropped rather than taking the chat (or the service) down.
			return;
		}
		chat.view = view;
		chat.info = { ...chat.info, title, updatedAt };
		this.#emit(chatId, event);
		this.#maybeNotify(chat, event);
	}

	#maybeNotify(chat: Chat, event: MirrorEvent): void {
		const notify = this.deps.notify;
		if (!notify || !this.#away || this.watching(chat.info.id)) return;
		const url = `/pc/${chat.info.id}`;
		const tag = `pc-${chat.info.id}`;
		const title = `PC · ${chat.info.title}`;
		if (event.kind === "mirror-approval") {
			const body = event.request.toolName === "AskUserQuestion" ? "Has a question for you" : `Wants to run ${event.request.toolName}`;
			notify({ title, body, url, tag });
		} else if (event.kind === "turn-end") {
			const last = [...chat.view.cards].reverse().find((card) => card.kind === "assistant");
			const body = last && last.kind === "assistant" ? last.text.replace(/\s+/g, " ").trim().slice(0, 140) || "Finished" : "Finished";
			notify({ title, body, url, tag });
		} else if (event.kind === "run-error") {
			notify({ title, body: `Stopped: ${event.message.slice(0, 140)}`, url, tag });
		}
	}

	#emit(chatId: string, event: PhoneMirrorEvent): void {
		for (const listener of this.#watchers.get(chatId) ?? []) listener(event);
	}
}
