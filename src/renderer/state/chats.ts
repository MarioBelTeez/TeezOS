import { effortLabel } from "../../shared/effort.ts";
import { agentDefaults } from "../../shared/agent-defaults.ts";
import { create } from "zustand";
import type { AgentKind } from "../../main/agents/registry.ts";
import type { ChatApproval, ChatEvent, ChatPause, ChatRemote } from "../../preload/index.ts";
import type { ChatSpawned, WorkerWorktree } from "../../shared/orchestrator.ts";
import { splitDataUrl } from "../../shared/images.ts";
import { confirmHere } from "../shell/windows.ts";
import { useUi } from "./ui.ts";
import { chatToEvict, moveTab } from "../chat/tab-order.ts";
import { readSavedTabs, tabsToSave, writeSavedTabs } from "../chat/open-tabs.ts";
import type { PastedImage } from "../chat/pasted-images.ts";
import {
	EMPTY_CHAT,
	addApproval,
	applyPause,
	addNotice,
	addUserMessage,
	decideApproval,
	foldHistory,
	reduceChat,
	type Card,
	type ChatView,
} from "../chat/reduce.ts";

/**
 * Every chat the window knows about. A workspace has one active chat; older
 * ones stay open until closed so switching back keeps the conversation.
 */

export type Chat = ChatView & {
	readonly chatId: string;
	readonly workspaceId: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly permission: string;
	/** See shared/effort.ts: Claude "" = the model's default; Antigravity low / medium / high. */
	readonly effort: string;
	readonly title: string;
	readonly createdAt: number;
	/** Opened by a Teez Orchestrator chat (a worker). */
	readonly byLead?: boolean;
	/** The Lead chat that currently owns this worker, if any. */
	readonly leadChatId?: string;
	/** A Teez Orchestrator chat: it can start workers with the `teezos` command. */
	readonly lead?: boolean;
	/** Isolated git worktree checkout if this chat runs inside one. */
	readonly worktree?: WorkerWorktree;
	/** Brought back after a restart; its conversation is read when the tab is first shown. */
	readonly unread?: boolean;
};

export type OpenChatOptions = {
	readonly agent?: AgentKind;
	readonly model?: string;
	readonly permission?: string;
	readonly effort?: string;
	readonly resume?: string;
	readonly title?: string;
	/** Cards to show before the first live event, e.g. a resumed transcript. */
	readonly history?: readonly Card[];
	/** Text put in the composer, not sent: the hand-over from a chat with the other agent. */
	readonly prefill?: string;
	/** Teez Orchestrator: an ordinary tab that also gets the `teezos` command to start workers. */
	readonly lead?: boolean;
	/** When continuing an existing Lead chat, adopt its workers. */
	readonly inheritLead?: string;
	/** The TeezAI Helper's chat: no tab, it lives in the Helper drawer or panel. */
	readonly helper?: boolean;
	/** True or a slug string to spin up an isolated git worktree for this chat. */
	readonly worktree?: boolean | string;
	/** Attach the new chat directly to an existing managed git worktree. */
	readonly existingWorktree?: WorkerWorktree;
};

type ChatsState = {
	readonly chats: Readonly<Record<string, Chat>>;
	readonly activeByWorkspace: Readonly<Record<string, string>>;
	/** Tab order per workspace: new chats at the end, rearranged by dragging. */
	readonly orderByWorkspace: Readonly<Record<string, readonly string[]>>;
	/** The TeezAI Helper's current chat, if one is open. */
	readonly helperChatId: string | null;
	/** A worker the Lead opened: a tab at the end, not brought to the front. */
	readonly handleSpawned: (spawned: ChatSpawned) => void;
	/** A chat closed by the main process (e.g. `teezos close ID`). */
	readonly handleClosed: (chatId: string) => void;
	readonly openChat: (workspaceId: string, options?: OpenChatOptions) => Promise<string | null>;
	readonly ensureChat: (workspaceId: string) => Promise<string | null>;
	/** Brings back the tabs open when TeezOS was last closed. Once per workspace; later calls wait for the first. */
	readonly restoreTabs: (workspaceId: string) => Promise<void>;
	/** Reads the conversation of a tab that was brought back. */
	readonly loadHistory: (chatId: string) => Promise<void>;
	/** Remembers the open tabs for the next start. */
	readonly saveTabs: () => void;
	readonly activate: (workspaceId: string, chatId: string) => void;
	/** Moves a tab before (or `after`) another tab of the same workspace. */
	readonly reorder: (workspaceId: string, moved: string, target: string, after: boolean) => void;
	/** `images` were pasted into the composer; the chat keeps only their thumbnails. */
	readonly send: (chatId: string, text: string, images?: readonly PastedImage[]) => void;
	/** Re-sends the last user message (including any attached images) after an interrupted or failed turn. */
	readonly retryLast: (chatId: string) => void;
	/** Appends an informational notice card to a chat (used by local `/checkpoint`, `/doctor` commands). */
	readonly postNotice: (chatId: string, text: string) => void;
	readonly stop: (chatId: string) => void;
	readonly approve: (chatId: string, requestId: string, decision: "allow" | "deny", updatedInput?: Record<string, unknown>) => void;
	readonly setModel: (chatId: string, model: string) => void;
	readonly setPermission: (chatId: string, mode: string) => void;
	readonly setEffort: (chatId: string, effort: string) => void;
	readonly close: (chatId: string) => void;
	readonly handleEvent: (envelope: ChatEvent) => void;
	readonly handleApproval: (envelope: ChatApproval) => void;
	/** A message sent or an approval answered from the phone: shown as if done here. */
	readonly handleRemote: (remote: ChatRemote) => void;
	readonly handlePause: (change: ChatPause) => void;
	/** Cancel the wait for a limit reset; the banner goes when main confirms. */
	readonly cancelPause: (chatId: string) => void;
};

/** Requests in flight, so two components asking at once get one chat. */
const opening = new Map<string, Promise<string | null>>();
const restoring = new Map<string, Promise<void>>();
/** Workspaces whose saved tabs are back: only then may what is open replace what was saved. */
const restored = new Set<string>();
/** Chats closed here: a late event from their dying session must not revive them. */
const closed = new Set<string>();
/** Last outgoing user turn per chat (with full pasted images), so Retry preserves screenshots. */
const lastPayloadByChat = new Map<string, { readonly text: string; readonly images: readonly PastedImage[] }>();
/**
 * Open chats per workspace before opening another asks to close the oldest
 * idle one; each holds a live agent process. Every open chat has a tab, so
 * none is ever closed without asking.
 */
const MAX_CHATS_PER_WORKSPACE = 12;

export const useChats = create<ChatsState>((set, get) => {
	const update = (chatId: string, change: (chat: Chat) => Chat): void => {
		const chat = get().chats[chatId];
		if (!chat) return;
		set({ chats: { ...get().chats, [chatId]: change(chat) } });
	};

	const restore = async (workspaceId: string): Promise<void> => {
		const saved = readSavedTabs(workspaceId);
		if (!saved) return;
		// A session deleted since (or by another program) gets no tab.
		const alive = await Promise.all(saved.tabs.map((t) => t.sessionId === "" || window.teez.sessions.transcriptFile(workspaceId, t.sessionId, t.agent).then(Boolean, () => false)));
		const made: Record<string, Chat> = {};
		let front: string | undefined;
		for (const [i, tab] of saved.tabs.entries()) {
			if (!alive[i]) continue;
			const { agent, model, permission, effort, title, sessionId } = tab;
			// No AI starts here: that happens with the first message.
			const chatId = await window.teez.chat.create({
				workspaceId,
				agent,
				model,
				permission,
				effort,
				...(sessionId ? { resume: sessionId } : {}),
				...(tab.lead ? { role: "lead" as const } : {}),
				...(tab.worktree ? { existingWorktree: tab.worktree } : {}),
			});
			if (!chatId) continue;
			let restoredWt: WorkerWorktree | undefined;
			if (tab.worktree) {
				restoredWt = (await window.teez.chat.worktree?.(chatId).catch(() => null)) ?? undefined;
				// If the worktree was deleted while TeezOS was closed, never silently drop the tab onto the main branch.
				if (!restoredWt) {
					window.teez.chat.close(chatId);
					continue;
				}
			}
			made[chatId] = {
				...(get().chats[chatId] ?? EMPTY_CHAT),
				sessionId,
				chatId,
				workspaceId,
				agent,
				model,
				permission,
				effort,
				title,
				createdAt: Date.now(),
				...(tab.lead ? { lead: true } : {}),
				...(tab.worker ? { byLead: true } : {}),
				...(restoredWt ? { worktree: restoredWt } : {}),
				...(sessionId ? { unread: true } : {}),
			};
			if (i === saved.active) front = chatId;
		}
		const ids = Object.keys(made);
		if (ids.length === 0) return;
		const active = get().activeByWorkspace[workspaceId] ?? front ?? ids.at(-1);
		set({
			chats: { ...get().chats, ...made },
			orderByWorkspace: { ...get().orderByWorkspace, [workspaceId]: [...ids, ...(get().orderByWorkspace[workspaceId] ?? [])] },
			...(active ? { activeByWorkspace: { ...get().activeByWorkspace, [workspaceId]: active } } : {}),
		});
	};

	return {
		chats: {},
		activeByWorkspace: {},
		orderByWorkspace: {},
		helperChatId: null,

		openChat: async (workspaceId, options = {}) => {
			if (!options.helper) await get().restoreTabs(workspaceId);
			// The chat in front of you now is never the one closed to make room:
			// switching agents opens a new chat next to it, not instead of it.
			const previous = get().activeByWorkspace[workspaceId];
			const inWorkspace = Object.values(get().chats).filter((c) => c.workspaceId === workspaceId && c.chatId !== get().helperChatId);
			const evict = options.helper ? null : chatToEvict(inWorkspace, previous, MAX_CHATS_PER_WORKSPACE);
			if (evict && !confirmHere(`Close the oldest idle chat «${evict.title}»?`)) return null;

			const settings = await window.teez.settings.get();
			const agent = options.agent ?? settings.agent.defaultAgent;
			const defaults = agentDefaults(agent, settings.agent);
			const model = options.model ?? defaults.model;
			const permission = options.permission ?? defaults.permission;
			const effort = options.effort ?? defaults.effort;

			const chatId = await window.teez.chat.create({
				workspaceId,
				agent,
				model,
				permission,
				effort,
				...(options.resume ? { resume: options.resume } : {}),
				...(options.lead ? { role: "lead" as const } : options.helper ? { role: "helper" as const } : {}),
				...(options.inheritLead ? { inheritLead: options.inheritLead } : {}),
				...(options.worktree !== undefined ? { worktree: options.worktree } : {}),
				...(options.existingWorktree ? { existingWorktree: options.existingWorktree } : {}),
			});
			const wantsWt = Boolean(options.worktree || options.existingWorktree);
			if (!chatId) {
				if (wantsWt) useUi.getState().toast("Could not open an isolated git worktree in this folder.", "error");
				return null;
			}
			let resolvedWt: WorkerWorktree | undefined;
			if (wantsWt) {
				resolvedWt = window.teez.chat.worktree
					? ((await window.teez.chat.worktree(chatId).catch(() => null)) ?? undefined)
					: options.existingWorktree;
				if (!resolvedWt) {
					window.teez.chat.close(chatId);
					useUi.getState().toast("That isolated git worktree is no longer available.", "error");
					return null;
				}
			}

			const history = options.history ?? [];
			const base: ChatView = {
				...EMPTY_CHAT,
				cards: history,
				nextId: history.length + 1,
				sessionId: options.resume ?? "",
			};
			// Events can arrive before this line runs (a failed start is reported
			// immediately); keep whatever got folded in already.
			const early = get().chats[chatId];
			const defaultTitle = resolvedWt ? `Worktree: ${resolvedWt.branch.replace(/^teezos\//, "")}` : "New chat";
			const chat: Chat = {
				...(early ?? base),
				chatId,
				workspaceId,
				agent,
				model,
				permission,
				effort,
				title: options.title ?? (early?.title && early.title !== "New chat" ? early.title : defaultTitle),
				createdAt: Date.now(),
				...(options.lead ? { lead: true } : {}),
				...(resolvedWt ? { worktree: resolvedWt } : {}),
			};
			if (options.helper) {
				const old = get().helperChatId;
				set({ chats: { ...get().chats, [chatId]: chat }, helperChatId: chatId });
				// One Helper chat at a time: a new one replaces the last.
				if (old && old !== chatId) get().close(old);
				return chatId;
			}
			const order = get().orderByWorkspace[workspaceId] ?? [];
			const nextChats: Record<string, Chat> = { ...get().chats, [chatId]: chat };
			if (options.lead && options.inheritLead) {
				for (const [id, existing] of Object.entries(nextChats)) {
					if (existing.leadChatId === options.inheritLead) nextChats[id] = { ...existing, leadChatId: chatId };
				}
			}
			set({
				chats: nextChats,
				activeByWorkspace: { ...get().activeByWorkspace, [workspaceId]: chatId },
				orderByWorkspace: {
					...get().orderByWorkspace,
					[workspaceId]: order.includes(chatId) ? order : [...order, chatId],
				},
			});
			// The composer shows the active chat, so the text lands in the new one,
			// ahead of anything already typed.
			if (options.prefill) useUi.getState().insertIntoComposer(options.prefill, { mode: "prefill" });
			// The chat agreed to above, unless it started a turn in the meantime.
			if (evict && get().chats[evict.chatId]?.running === false) get().close(evict.chatId);
			return chatId;
		},

		ensureChat: (workspaceId) => {
			const active = get().activeByWorkspace[workspaceId];
			if (active && get().chats[active]) return Promise.resolve(active);
			const inFlight = opening.get(workspaceId);
			if (inFlight) return inFlight;
			const promise = get()
				.restoreTabs(workspaceId)
				.then(() => {
					const back = get().activeByWorkspace[workspaceId];
					return back && get().chats[back] ? back : get().openChat(workspaceId);
				})
				.finally(() => opening.delete(workspaceId));
			opening.set(workspaceId, promise);
			return promise;
		},

		restoreTabs: (workspaceId) => {
			const known = restoring.get(workspaceId);
			if (known) return known;
			const promise = restore(workspaceId)
				.catch(() => useUi.getState().toast("Could not reopen your last chats. They are in Past sessions.", "error"))
				.then(() => {
					restored.add(workspaceId);
					get().saveTabs();
				});
			restoring.set(workspaceId, promise);
			return promise;
		},

		loadHistory: async (chatId) => {
			const chat = get().chats[chatId];
			if (!chat?.unread) return;
			const { unread: _, ...read } = chat;
			set({ chats: { ...get().chats, [chatId]: read } });
			try {
				const past = foldHistory(await window.teez.sessions.transcript(chat.workspaceId, chat.sessionId, chat.agent)).cards;
				// Before anything that happened meanwhile, with ids of their own.
				update(chatId, (c) => ({ ...c, cards: [...past.map((card) => ({ ...card, id: `past-${card.id}` })), ...c.cards] }));
			} catch {
				useUi.getState().toast("Could not read that chat's earlier messages. The AI still has them.", "error");
			}
		},

		saveTabs: () => {
			const { chats, orderByWorkspace, activeByWorkspace } = get();
			for (const id of restored) writeSavedTabs(id, tabsToSave(chats, orderByWorkspace[id] ?? [], activeByWorkspace[id]));
		},

		activate: (workspaceId, chatId) =>
			set({ activeByWorkspace: { ...get().activeByWorkspace, [workspaceId]: chatId } }),

		reorder: (workspaceId, moved, target, after) => {
			const order = get().orderByWorkspace[workspaceId] ?? [];
			const next = moveTab(order, moved, target, after);
			if (next !== order) set({ orderByWorkspace: { ...get().orderByWorkspace, [workspaceId]: next } });
		},

		send: (chatId, text, images = []) => {
			const trimmed = text.trim();
			if (!trimmed && images.length === 0) return;
			lastPayloadByChat.set(chatId, { text: trimmed, images });
			const title = trimmed || "Image";
			update(chatId, (chat) => ({
				...chat,
				...addUserMessage(chat, trimmed, images.map((image) => image.thumb)),
				title: chat.title === "New chat" ? title.replace(/\s+/g, " ").slice(0, 60) : chat.title,
			}));
			window.teez.chat.send(chatId, trimmed, images.map((image) => splitDataUrl(image.url)));
		},

		retryLast: (chatId) => {
			const cached = lastPayloadByChat.get(chatId);
			if (cached) {
				get().send(chatId, cached.text, cached.images);
				return;
			}
			const cards = get().chats[chatId]?.cards ?? [];
			const last = [...cards].reverse().find((c) => c.kind === "user");
			if (last && last.kind === "user") get().send(chatId, last.text);
		},

		postNotice: (chatId, text) => {
			update(chatId, (chat) => ({ ...chat, ...addNotice(chat, text) }));
		},

		stop: (chatId) => window.teez.chat.stop(chatId),

		approve: (chatId, requestId, decision, updatedInput) => {
			window.teez.chat.approve(chatId, requestId, decision, updatedInput);
			update(chatId, (chat) => ({ ...chat, ...decideApproval(chat, requestId, decision) }));
		},

		setModel: (chatId, model) => {
			const previous = get().chats[chatId]?.model;
			if (previous === undefined) return;
			// The other model's default level is told right after.
			update(chatId, (chat) => ({ ...chat, model, reportedEffort: null }));
			window.teez.chat.setModel(chatId, model).then(
				() => update(chatId, (chat) => (chat.model === model ? { ...chat, ...addNotice(chat, `Model: ${model || "default"}`) } : chat)),
				() => {
					update(chatId, (chat) => (chat.model === model ? { ...chat, model: previous } : chat));
					useUi.getState().toast("Could not change the model of that chat.", "error");
				},
			);
		},

		setPermission: (chatId, permission) => {
			const previous = get().chats[chatId]?.permission;
			if (previous === undefined) return;
			update(chatId, (chat) => ({ ...chat, permission }));
			window.teez.chat.setPermission(chatId, permission).then(
				() => update(chatId, (chat) => (chat.permission === permission ? { ...chat, ...addNotice(chat, `Permissions: ${permission}`) } : chat)),
				() => {
					update(chatId, (chat) => (chat.permission === permission ? { ...chat, permission: previous } : chat));
					useUi.getState().toast("Could not change the permissions of that chat.", "error");
				},
			);
		},

		setEffort: (chatId, effort) => {
			window.teez.chat.setEffort(chatId, effort).catch(() => useUi.getState().toast("Could not change the effort of that chat.", "error"));
			update(chatId, (chat) => ({
				...chat,
				...addNotice(chat, `Effort: ${effortLabel(chat.agent, effort)}`),
				effort,
				reportedEffort: null,
			}));
		},

		close: (chatId) => {
			const chat = get().chats[chatId];
			closed.add(chatId);
			lastPayloadByChat.delete(chatId);
			window.teez.chat.close(chatId);
			const chats = { ...get().chats };
			delete chats[chatId];
			for (const [id, existing] of Object.entries(chats)) {
				if (existing.leadChatId === chatId) {
					const { leadChatId: _, ...rest } = existing;
					chats[id] = rest;
				}
			}
			const activeByWorkspace = { ...get().activeByWorkspace };
			if (chat && activeByWorkspace[chat.workspaceId] === chatId) {
				delete activeByWorkspace[chat.workspaceId];
			}
			const orderByWorkspace = chat
				? {
						...get().orderByWorkspace,
						[chat.workspaceId]: (get().orderByWorkspace[chat.workspaceId] ?? []).filter((id) => id !== chatId),
					}
				: get().orderByWorkspace;
			set({ chats, activeByWorkspace, orderByWorkspace, ...(get().helperChatId === chatId ? { helperChatId: null } : {}) });
		},

		handleClosed: (chatId) => {
			const chat = get().chats[chatId];
			closed.add(chatId);
			lastPayloadByChat.delete(chatId);
			if (!chat) return;
			const chats = { ...get().chats };
			delete chats[chatId];
			for (const [id, existing] of Object.entries(chats)) {
				if (existing.leadChatId === chatId) {
					const { leadChatId: _, ...rest } = existing;
					chats[id] = rest;
				}
			}
			const prevOrder = get().orderByWorkspace[chat.workspaceId] ?? [];
			const nextOrder = prevOrder.filter((id) => id !== chatId);
			const activeByWorkspace = { ...get().activeByWorkspace };
			if (activeByWorkspace[chat.workspaceId] === chatId) {
				const idx = prevOrder.indexOf(chatId);
				const neighbour = nextOrder[idx] ?? nextOrder[idx - 1];
				if (neighbour) activeByWorkspace[chat.workspaceId] = neighbour;
				else delete activeByWorkspace[chat.workspaceId];
			}
			set({
				chats,
				activeByWorkspace,
				orderByWorkspace: { ...get().orderByWorkspace, [chat.workspaceId]: nextOrder },
				...(get().helperChatId === chatId ? { helperChatId: null } : {}),
			});
		},

		handleEvent: ({ chatId, event }) => {
			if (closed.has(chatId)) return;
			const existing = get().chats[chatId];
			if (!existing) {
				// An event for a chat whose create() has not returned yet.
				const placeholder: Chat = {
					...reduceChat(EMPTY_CHAT, event),
					chatId,
					workspaceId: "",
					agent: "claude",
					model: "",
					permission: "default",
					effort: "",
					title: "New chat",
					createdAt: Date.now(),
				};
				set({ chats: { ...get().chats, [chatId]: placeholder } });
				return;
			}
			update(chatId, (chat) => ({ ...chat, ...reduceChat(chat, event) }));
		},

		handleSpawned: (spawned) => {
			if (closed.has(spawned.chatId)) return;
			// Events may have come first (the task was sent at once): keep what they folded in.
			const early = get().chats[spawned.chatId];
			const base: ChatView = early ?? EMPTY_CHAT;
			const chat: Chat = {
				...base,
				...(early ? {} : addUserMessage(base, spawned.task)),
				chatId: spawned.chatId,
				workspaceId: spawned.workspaceId,
				agent: spawned.agent,
				model: spawned.model,
				permission: spawned.permission,
				effort: spawned.effort,
				title: spawned.title,
				createdAt: Date.now(),
				byLead: true,
				...(spawned.leadChatId ? { leadChatId: spawned.leadChatId } : {}),
				...(spawned.worktree ? { worktree: spawned.worktree } : {}),
			};
			const order = get().orderByWorkspace[spawned.workspaceId] ?? [];
			set({
				chats: { ...get().chats, [spawned.chatId]: chat },
				orderByWorkspace: {
					...get().orderByWorkspace,
					[spawned.workspaceId]: order.includes(spawned.chatId) ? order : [...order, spawned.chatId],
				},
				// A workspace with no chat open shows the worker; otherwise the open chat stays in front.
				...(get().activeByWorkspace[spawned.workspaceId] ? {} : { activeByWorkspace: { ...get().activeByWorkspace, [spawned.workspaceId]: spawned.chatId } }),
			});
			// A worker in a project not looked at yet: its own tabs come back beside it.
			void get().restoreTabs(spawned.workspaceId);
		},

		handleApproval: ({ chatId, request }) => {
			if (closed.has(chatId)) return;
			update(chatId, (chat) => ({ ...chat, ...addApproval(chat, request) }));
		},

		handleRemote: (remote) => {
			if (closed.has(remote.chatId) || !get().chats[remote.chatId]) return;
			if (remote.kind === "user") {
				update(remote.chatId, (chat) => ({
					...chat,
					...addUserMessage(chat, remote.text, (remote.images ?? []).filter((src) => src.startsWith("data:image/"))),
					title: chat.title === "New chat" && remote.text.trim() ? remote.text.replace(/\s+/g, " ").slice(0, 60) : chat.title,
				}));
			} else update(remote.chatId, (chat) => ({ ...chat, ...decideApproval(chat, remote.requestId, remote.decision) }));
		},

		handlePause: (change) => {
			if (closed.has(change.chatId)) return;
			update(change.chatId, (chat) => ({ ...chat, ...applyPause(chat, change) }));
		},

		cancelPause: (chatId) => window.teez.chat.cancelPause(chatId),
	};
});
