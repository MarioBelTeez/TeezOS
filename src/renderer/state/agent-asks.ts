import { create } from "zustand";
import { chatRootId } from "../agents/tree.ts";

/**
 * Which chats wait for the user: an approval or a question is open and the
 * agent can't go on without an answer. For the Agents view's live map, and
 * kept apart from the chats store for the same reason as agent-leads.ts: that
 * one changes with every streamed token. An open request is always a card of
 * its own, so a chat's cards are only read when there is one more of them, or
 * when the chat was already waiting.
 */

type AskingChat = { readonly cards: readonly { readonly kind: string; readonly decision?: string }[] };
type AskingChats = Readonly<Record<string, AskingChat>>;

const asks = (chat: AskingChat): boolean => chat.cards.some((card) => card.kind === "approval" && card.decision === "pending");

/** The waiting chats' root ids after the chats changed; the same set when they are the same. */
export function nextAsking(known: ReadonlySet<string>, chats: AskingChats, previous: AskingChats): ReadonlySet<string> {
	let next: Set<string> | null = null;
	const change = (): Set<string> => (next ??= new Set(known));
	for (const [chatId, chat] of Object.entries(chats)) {
		const old = previous[chatId];
		if (old === chat || old?.cards === chat.cards) continue;
		const id = chatRootId(chatId);
		const waited = known.has(id);
		if (!waited && old?.cards.length === chat.cards.length) continue;
		if (asks(chat) !== waited) {
			if (waited) change().delete(id);
			else change().add(id);
		}
	}
	for (const chatId of Object.keys(previous)) {
		if (!chats[chatId] && known.has(chatRootId(chatId))) change().delete(chatRootId(chatId));
	}
	return next ?? known;
}

type AgentAsksState = {
	/** Root ids in the agent tree. */
	readonly asking: ReadonlySet<string>;
	readonly update: (chats: AskingChats, previous: AskingChats) => void;
};

export const useAgentAsks = create<AgentAsksState>((set, get) => ({
	asking: new Set(),
	update: (chats, previous) => {
		if (chats === previous) return;
		const asking = nextAsking(get().asking, chats, previous);
		if (asking !== get().asking) set({ asking });
	},
}));
