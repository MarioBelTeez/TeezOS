import { create } from "zustand";
import { chatRootId } from "../agents/tree.ts";
import type { LeadLookup } from "../agents/map-scenes.ts";

/**
 * Which orchestrator each worker chat belongs to, for the Agents view's live
 * map. Kept apart from the chats store because that one changes with every
 * streamed token: App.tsx updates this only when a chat opens or closes.
 */

type LeadChat = { readonly leadChatId?: string };

/**
 * The lookup after the open chats changed; the same object when it says the
 * same. A closed worker keeps its orchestrator while that one is open: its
 * box is still on the map for a while. A worker let go by its orchestrator
 * is open without one, so it stands on its own again.
 */
export function nextLeads(known: LeadLookup, chats: Readonly<Record<string, LeadChat>>): LeadLookup {
	const next: Record<string, string> = {};
	const open = new Set(Object.keys(chats).map(chatRootId));
	for (const [worker, lead] of Object.entries(known)) {
		if (!open.has(worker) && open.has(lead)) next[worker] = lead;
	}
	for (const [chatId, chat] of Object.entries(chats)) {
		if (chat.leadChatId) next[chatRootId(chatId)] = chatRootId(chat.leadChatId);
	}
	const ids = Object.keys(next);
	const same = ids.length === Object.keys(known).length && ids.every((id) => known[id] === next[id]);
	return same ? known : next;
}

type AgentLeadsState = {
	readonly leadOf: LeadLookup;
	readonly update: (chats: Readonly<Record<string, LeadChat>>) => void;
};

export const useAgentLeads = create<AgentLeadsState>((set, get) => ({
	leadOf: {},
	update: (chats) => {
		const leadOf = nextLeads(get().leadOf, chats);
		if (leadOf !== get().leadOf) set({ leadOf });
	},
}));
