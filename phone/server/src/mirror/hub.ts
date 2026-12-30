import type { UiEvent } from "../../../../src/main/claude/events.ts";
import { applyChatEvent, chatRootId, childrenOf, EMPTY_TREE, endChat, prune, visibleRoots, type AgentNode, type AgentTree, type ChatMeta } from "../../../../src/renderer/agents/tree.ts";
import type { Card, ChatView } from "../../../../src/renderer/chat/reduce.ts";
import {
	foldMirror,
	isWaiting,
	MIRROR_ACK_MS,
	MIRROR_AGENT_STEP_CHARS,
	MIRROR_MAX_AGENT_NODES,
	MIRROR_MAX_CHATS,
	viewFromCards,
	type MirrorAgent,
	type MirrorAgentNode,
	type MirrorAgents,
	type MirrorChatInfo,
	type MirrorCommand,
	type MirrorEvent,
	type MirrorListItem,
	type MirrorSnapshot,
	type MirrorUpdate,
	type MirrorUsage,
} from "../../../../src/shared/mirror.ts";
import type { PushOptions, PushPayload } from "../push.ts";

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

/** `resolved`: the model the session says it runs (`session-ready`), e.g. "claude-opus-5-6" for the alias "opus". */
type Chat = { info: MirrorChatInfo; view: ChatView; resolved: string };
type PendingApproval = Extract<Card, { kind: "approval" }>;

const isPendingApproval = (card: Card): card is PendingApproval => card.kind === "approval" && card.decision === "pending";
/** An approval's key in the pushed set: one push per request, ever. */
const pushKey = (chatId: string, requestId: string): string => `${chatId} ${requestId}`;
const approvalBody = (toolName: string): string => (toolName === "AskUserQuestion" || toolName === "ask_question" ? "Has a question for you" : `Wants to run ${toolName}`);
/** `images` / `acks`: what the PC said it can do when it connected. */
type Pc = { readonly send: (command: MirrorCommand) => void; readonly close: () => void; readonly images?: boolean; readonly acks?: boolean };

/**
 * What became of a phone command: the PC confirmed it (`acked`); it went to a
 * PC that never confirms anything, so nobody knows (`sent`, the old behaviour);
 * no PC (`offline`); or the PC did not confirm it in time or dropped first
 * (`unconfirmed`: the phone keeps the text and offers a retry).
 */
export type Delivery = "acked" | "sent" | "offline" | "unconfirmed";

export type MirrorHubDeps = {
	/** A push to the phone; only sent while nobody watches that chat on the phone and the PC is not in use. */
	readonly notify?: (payload: PushPayload, options?: PushOptions) => void;
	/** How long the PC may be gone before "PC went offline" is pushed: a reconnect within it says nothing. */
	readonly offlineGraceMs?: number;
	readonly now?: () => number;
};

/** Deeper than this is folded into its parent's line on the phone. */
const MAX_AGENT_DEPTH = 6;
/** Mirror events the PC adds itself: not the agent's, so the tree never sees them. */
const isAgentEvent = (event: MirrorEvent): event is UiEvent => !event.kind.startsWith("mirror-");

/** Waiting on the user: wake the phone for it, and keep trying an unreachable phone for hours, not one. */
export const WAITING_PUSH: PushOptions = { urgency: "high", ttl: 6 * 3600 };
const OFFLINE_GRACE_MS = 60_000;

export class MirrorHub {
	readonly #chats = new Map<string, Chat>();
	readonly #watchers = new Map<string, Set<(event: PhoneMirrorEvent) => void>>();
	#pc: Pc | null = null;
	/** True when the PC says nobody is at it (window not focused, or idle). */
	#away = false;
	/**
	 * Approvals and questions the phone was already pushed for (`pushKey`). The PC
	 * only counts as away after a while, so one that arrived before that is pushed
	 * when it flips to away; this keeps each to a single push.
	 */
	readonly #pushed = new Set<string>();
	/** Commands waiting for the PC's acknowledgement, by id. */
	readonly #unacked = new Map<string, Array<(delivery: Delivery) => void>>();
	/**
	 * The PC's Agents view, rebuilt here with its own reducer from every event
	 * the PC relays (the phone only streams the chat it has open). Kept across
	 * PC reconnects; empty after a server restart until chats work again.
	 */
	#tree: AgentTree = EMPTY_TREE;
	/** Pending "PC went offline" push, cancelled when the PC is back in time. */
	#offlineTimer: ReturnType<typeof setTimeout> | null = null;
	/** The plan limits the PC last sent (kept while it is offline: the phone shows when they were read). */
	#usage: MirrorUsage | null = null;

	constructor(readonly deps: MirrorHubDeps = {}) {}

	get connected(): boolean {
		return this.#pc !== null;
	}

	/** The PC's command stream opened. A second one replaces the first. Returns the disconnect. */
	connectPc(pc: Pc): () => void {
		const previous = this.#pc;
		this.#pc = pc;
		if (previous) previous.close();
		if (this.#offlineTimer) clearTimeout(this.#offlineTimer);
		this.#offlineTimer = null;
		return () => {
			if (this.#pc !== pc) return;
			this.#pc = null;
			this.#pushOfflineLater();
			// Written to a stream that is now gone: it may never have arrived.
			for (const id of [...this.#unacked.keys()]) this.#settle(id, "unconfirmed");
			for (const chatId of this.#chats.keys()) this.#emit(chatId, { kind: "mirror-offline" });
		};
	}

	/** True when a PC is connected and said it takes pictures. */
	get acceptsImages(): boolean {
		return this.#pc?.images === true;
	}

	/** Going away pushes every chat still waiting for an answer that has not been pushed yet. */
	setAway(away: boolean): void {
		const flipped = away && !this.#away;
		this.#away = away;
		if (!flipped) return;
		this.#prunePushed();
		for (const chat of this.#chats.values()) this.#pushWaiting(chat);
	}

	/**
	 * Every chat the PC has, in full: replaces whatever was held. `away` comes
	 * with it and is set first, so a PC back in use is not pushed for the old state.
	 */
	sync(chats: readonly MirrorSnapshot[], away?: boolean): void {
		if (away !== undefined) this.#away = away;
		const kept = new Set<string>();
		for (const snapshot of chats.slice(0, MIRROR_MAX_CHATS)) {
			kept.add(snapshot.id);
			this.#open(snapshot);
		}
		for (const chatId of [...this.#chats.keys()]) {
			if (kept.has(chatId)) continue;
			this.#chats.delete(chatId);
			this.#endAgents(chatId);
			this.#emit(chatId, { kind: "mirror-closed" });
		}
		this.#prunePushed();
	}

	apply(updates: readonly MirrorUpdate[]): void {
		for (const update of updates) {
			switch (update.type) {
				case "open":
					this.#open(update.chat);
					break;
				case "closed":
					if (this.#chats.delete(update.chatId)) {
						this.#endAgents(update.chatId);
						this.#emit(update.chatId, { kind: "mirror-closed" });
					}
					break;
				case "event":
					this.#event(update.chatId, update.event, update.title, update.updatedAt);
					break;
				case "info":
					this.#info(update);
					break;
				case "usage":
					this.#usage = update.usage;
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

	/**
	 * The PC's agent tree for the phone's Agents tab: visible roots newest
	 * first, each followed by its subtree. An Orchestrator worker's chat sits
	 * under its Lead's (when the Lead's chat is in view too), after the Lead's
	 * own subagents; plain chats stay on their own. A subagent that names no
	 * model runs on its parent's, and shows it. The plan limits come along.
	 */
	agents(): MirrorAgents {
		const now = this.#now();
		this.#tree = prune(this.#tree, now);
		const tree = this.#tree;
		const children = childrenOf(tree);
		const roots = visibleRoots(tree, now);
		const chatOf = (root: AgentNode): string | null => (root.kind === "chat" ? root.id.slice(chatRootId("").length) : null);
		const rootByChat = new Map<string, AgentNode>();
		for (const root of roots) {
			const chatId = chatOf(root);
			if (chatId) rootByChat.set(chatId, root);
		}
		// Worker chats by their Lead's root, oldest first like any children.
		const workers = new Map<string, AgentNode[]>();
		const nested = new Set<string>();
		for (const root of [...roots].reverse()) {
			const chatId = chatOf(root);
			const leadId = chatId ? this.#chats.get(chatId)?.info.leadId : undefined;
			const leadRoot = leadId && leadId !== chatId ? rootByChat.get(leadId) : undefined;
			if (!leadRoot) continue;
			const list = workers.get(leadRoot.id) ?? [];
			list.push(root);
			workers.set(leadRoot.id, list);
			nested.add(root.id);
		}

		const nodes: MirrorAgentNode[] = [];
		const added = new Set<string>();
		const add = (node: AgentNode, depth: number, chatId: string | null, parentId: string | null, parent: { model: string; agent: MirrorAgent } | null): void => {
			if (nodes.length >= MIRROR_MAX_AGENT_NODES || added.has(node.id)) return;
			added.add(node.id);
			const isChat = node.kind === "chat" && chatId !== null;
			const chat = isChat ? this.#chats.get(chatId) : undefined;
			const agent: MirrorAgent = chat?.info.agent ?? (node.kind === "antigravity" ? "agy" : node.kind === "codex" ? "codex" : (parent?.agent ?? "claude"));
			const model = chat ? this.#modelOf(chat) : node.model || (node.kind === "subagent" ? (parent?.model ?? "") : "");
			nodes.push({
				id: node.id,
				parentId,
				kind: node.kind,
				title: node.title,
				model,
				status: node.status,
				startedAt: node.startedAt,
				endedAt: node.endedAt,
				...(node.durationMs !== undefined ? { durationMs: node.durationMs } : {}),
				current: node.current.slice(0, MIRROR_AGENT_STEP_CHARS),
				depth: Math.min(depth, MAX_AGENT_DEPTH),
				chatId,
				waiting: isChat && isWaiting(chat?.view.cards ?? []),
				role: chat?.info.role ?? null,
				agent,
			});
			const here = { model, agent };
			for (const childId of children[node.id] ?? []) {
				const child = tree.nodes[childId];
				if (child) add(child, depth + 1, chatId, node.id, here);
			}
			for (const worker of workers.get(node.id) ?? []) add(worker, depth + 1, chatOf(worker), node.id, null);
		};
		for (const root of roots) if (!nested.has(root.id)) add(root, 0, chatOf(root), null, null);
		// Leads that point at each other (never on a real PC) still show, each on its own.
		for (const root of roots) if (!added.has(root.id)) add(root, 0, chatOf(root), null, null);
		return { connected: this.connected, now, nodes, usage: this.#usage };
	}

	/** The plan limits the PC last sent, or null. */
	get usage(): MirrorUsage | null {
		return this.#usage;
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

	/**
	 * Passes a phone command to the PC and, when the PC acknowledges commands,
	 * waits up to `timeoutMs` for it to confirm this one. A command without an
	 * id, or a PC that never acks (older TeezOS), comes back `sent` at once.
	 */
	deliver(command: MirrorCommand, timeoutMs = MIRROR_ACK_MS): Promise<Delivery> {
		const pc = this.#pc;
		if (!pc || !this.#chats.has(command.chatId)) return Promise.resolve("offline");
		const id = command.id;
		if (!pc.acks || id === undefined) {
			// An id means nothing to a PC that never confirms: it is sent the command as before.
			const { id: _unused, ...body } = command;
			pc.send(body as MirrorCommand);
			return Promise.resolve("sent");
		}
		return new Promise<Delivery>((resolve) => {
			const timer = setTimeout(() => this.#settle(id, "unconfirmed"), timeoutMs);
			timer.unref?.();
			const settle = (delivery: Delivery): void => {
				clearTimeout(timer);
				resolve(delivery);
			};
			const waiting = this.#unacked.get(id);
			if (waiting) waiting.push(settle);
			else this.#unacked.set(id, [settle]);
			pc.send(command);
		});
	}

	/** The PC confirmed these commands. */
	ack(ids: readonly string[]): void {
		for (const id of ids) this.#settle(id, "acked");
	}

	#settle(id: string, delivery: Delivery): void {
		const waiting = this.#unacked.get(id);
		if (!waiting) return;
		this.#unacked.delete(id);
		for (const settle of waiting) settle(delivery);
	}

	#open(snapshot: MirrorSnapshot): void {
		const { cards, running, sessionId, ...info } = snapshot;
		const previous = this.#chats.get(snapshot.id);
		if (!previous && this.#chats.size >= MIRROR_MAX_CHATS) this.#dropOldest();
		// A fresh copy of the same chat keeps what its session said it runs, unless the model was switched.
		const resolved = previous && previous.info.model === info.model ? previous.resolved : "";
		const chat: Chat = { info, view: viewFromCards(cards, running, sessionId), resolved };
		this.#chats.set(snapshot.id, chat);
		this.#syncAgents(chat);
		this.#emit(snapshot.id, { kind: "mirror-sync" });
		// An approval that came while the PC was disconnected arrives in a snapshot, not as an event.
		if (this.#away) this.#pushWaiting(chat);
	}

	#dropOldest(): void {
		let oldest: Chat | null = null;
		for (const chat of this.#chats.values()) if (!oldest || chat.info.updatedAt < oldest.info.updatedAt) oldest = chat;
		if (oldest) {
			this.#chats.delete(oldest.info.id);
			this.#endAgents(oldest.info.id);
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
		if (event.kind === "session-ready" && typeof event.model === "string" && event.model && event.model.length <= 120) chat.resolved = event.model;
		if (isAgentEvent(event)) this.#agentEvent(chat, event);
		if (event.kind === "mirror-decided") this.#pushed.delete(pushKey(chatId, event.requestId));
		this.#emit(chatId, event);
		this.#maybeNotify(chat, event);
	}

	/** How many chats wait on the user: the app-icon badge every PC push carries. */
	#waitingCount(): number {
		let count = 0;
		for (const chat of this.#chats.values()) if (isWaiting(chat.view.cards)) count += 1;
		return count;
	}

	#notify(payload: PushPayload, options?: PushOptions): void {
		this.deps.notify?.({ ...payload, badge: this.#waitingCount() }, options);
	}

	#maybeNotify(chat: Chat, event: MirrorEvent): void {
		const notify = this.deps.notify;
		if (!notify || !this.#away || this.watching(chat.info.id)) return;
		const url = `/pc/${chat.info.id}`;
		const tag = `pc-${chat.info.id}`;
		const title = `PC · ${chat.info.title}`;
		if (event.kind === "mirror-approval") {
			this.#pushed.add(pushKey(chat.info.id, event.request.id));
			this.#notify({ title, body: approvalBody(event.request.toolName), url, tag }, WAITING_PUSH);
		} else if (event.kind === "turn-end") {
			const last = [...chat.view.cards].reverse().find((card) => card.kind === "assistant");
			const body = last && last.kind === "assistant" ? last.text.replace(/\s+/g, " ").trim().slice(0, 140) || "Finished" : "Finished";
			this.#notify({ title, body, url, tag });
		} else if (event.kind === "run-error") {
			this.#notify({ title, body: `Stopped: ${event.message.slice(0, 140)}`, url, tag });
		}
	}

	#now(): number {
		return (this.deps.now ?? Date.now)();
	}

	/** What a chat runs on: what its session said, else what the PC picked ("" is the agent's default). */
	#modelOf(chat: Chat): string {
		return chat.resolved || chat.info.model;
	}

	#meta(chat: Chat): ChatMeta {
		return { chatId: chat.info.id, title: chat.info.title, agent: chat.info.agent, model: this.#modelOf(chat) };
	}

	/** A chat's model, role or Lead changed on the PC. */
	#info(update: Extract<MirrorUpdate, { type: "info" }>): void {
		const chat = this.#chats.get(update.chatId);
		if (!chat) return;
		if (chat.info.model !== update.model) chat.resolved = "";
		const { id, title, agent, workspace, updatedAt } = chat.info;
		chat.info = { id, title, agent, workspace, updatedAt, model: update.model, ...(update.role ? { role: update.role } : {}), ...(update.leadId ? { leadId: update.leadId } : {}) };
	}

	#agentEvent(chat: Chat, event: UiEvent): void {
		try {
			this.#tree = applyChatEvent(this.#tree, this.#meta(chat), event, this.#now());
		} catch {
			// A malformed event leaves the tree as it was.
		}
	}

	/** A fresh copy of a chat: its root runs when the chat does, and ends when a turn ended while the PC was away from the server. */
	#syncAgents(chat: Chat): void {
		const root = this.#tree.nodes[chatRootId(chat.info.id)];
		if (chat.view.running) this.#agentEvent(chat, { kind: "text-delta", sessionId: chat.view.sessionId, text: "" } as UiEvent);
		else if (root?.status === "running") this.#agentEvent(chat, { kind: "turn-end" } as UiEvent);
	}

	#endAgents(chatId: string): void {
		this.#tree = endChat(this.#tree, chatId, this.#now());
	}

	/** One push for a chat with answers waiting that were never pushed (while away, and not open on the phone). */
	#pushWaiting(chat: Chat): void {
		const notify = this.deps.notify;
		if (!notify || !this.#away || this.watching(chat.info.id)) return;
		const fresh = chat.view.cards.filter(isPendingApproval).filter((card) => !this.#pushed.has(pushKey(chat.info.id, card.requestId)));
		const first = fresh[0];
		if (!first) return;
		for (const card of fresh) this.#pushed.add(pushKey(chat.info.id, card.requestId));
		const body = fresh.length > 1 ? `${approvalBody(first.toolName)} (+${fresh.length - 1} more)` : approvalBody(first.toolName);
		this.#notify({ title: `PC · ${chat.info.title}`, body, url: `/pc/${chat.info.id}`, tag: `pc-${chat.info.id}` }, WAITING_PUSH);
	}

	/**
	 * The PC dropped while away: once the grace has passed without it coming
	 * back, one push per chat that was mid-turn, so a chat that silently stopped
	 * is not left for the user to find hours later.
	 */
	#pushOfflineLater(): void {
		const notify = this.deps.notify;
		if (!notify || !this.#away) return;
		const running = [...this.#chats.values()].filter((chat) => chat.view.running).map((chat) => chat.info.id);
		if (running.length === 0) return;
		if (this.#offlineTimer) clearTimeout(this.#offlineTimer);
		this.#offlineTimer = setTimeout(() => {
			this.#offlineTimer = null;
			if (this.#pc) return;
			for (const chatId of running) {
				const chat = this.#chats.get(chatId);
				if (!chat || this.watching(chatId)) continue;
				this.#notify({ title: `PC · ${chat.info.title}`, body: "PC went offline while this chat was running.", url: `/pc/${chatId}`, tag: `pc-${chatId}` });
			}
		}, this.deps.offlineGraceMs ?? OFFLINE_GRACE_MS);
		this.#offlineTimer.unref?.();
	}

	/** Forgets pushed approvals that no longer wait (answered, expired, or their chat closed). */
	#prunePushed(): void {
		const waiting = new Set<string>();
		for (const chat of this.#chats.values()) for (const card of chat.view.cards) if (isPendingApproval(card)) waiting.add(pushKey(chat.info.id, card.requestId));
		for (const key of this.#pushed) if (!waiting.has(key)) this.#pushed.delete(key);
	}

	#emit(chatId: string, event: PhoneMirrorEvent): void {
		for (const listener of this.#watchers.get(chatId) ?? []) listener(event);
	}
}
