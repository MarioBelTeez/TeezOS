import { create } from "zustand";

/**
 * Chats handed to the phone (Remote Control). While one is out, its session
 * runs in a terminal tab as `claude --resume <id> --remote-control`; the chat
 * module shows a "Bring back" bar for it instead of losing track of it.
 * Kept in memory: after a restart, Past sessions still has every session.
 */

export type PhoneHandover = {
	readonly workspaceId: string;
	readonly sessionId: string;
	readonly title: string;
	readonly model: string;
};

type HandoverState = {
	readonly handovers: readonly PhoneHandover[];
	readonly add: (handover: PhoneHandover) => void;
	readonly remove: (sessionId: string) => void;
};

export const usePhoneHandovers = create<HandoverState>((set, get) => ({
	handovers: [],
	add: (handover) => set({ handovers: [...get().handovers.filter((h) => h.sessionId !== handover.sessionId), handover] }),
	remove: (sessionId) => set({ handovers: get().handovers.filter((h) => h.sessionId !== sessionId) }),
}));

/**
 * The tab that takes over when `chatId` goes to the phone: the one to its
 * right, else the one to its left (as closing a tab does). Null when it was
 * the only tab: then a new Claude chat opens rather than the default agent's.
 */
export function tabAfterHandover(order: readonly string[], chatId: string): string | null {
	const index = order.indexOf(chatId);
	if (index === -1) return null;
	return order[index + 1] ?? order[index - 1] ?? null;
}
