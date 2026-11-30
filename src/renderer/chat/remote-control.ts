import { useChats, type Chat } from "../state/chats.ts";
import { useUi } from "../state/ui.ts";
import { revealPanel } from "../shell/dock-actions.ts";
import { useTerminals } from "../terminal/TerminalDock.tsx";
import { foldHistory } from "./reduce.ts";
import { tabAfterHandover, usePhoneHandovers, type PhoneHandover } from "./phone-handover.ts";

/** How long a Claude process gets to let go of a session before another one takes it. */
const HANDOVER_DELAY_MS = 1500;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Only a Claude chat that has run a turn has a session file the CLI can resume. */
export function canRemoteControl(chat: Chat | null | undefined): chat is Chat {
	return !!chat && chat.agent === "claude" && chat.sessionId !== "";
}

/** Reopens a Claude session in the chat module with its whole history (what the phone added too). */
async function reopenHere(workspaceId: string, sessionId: string, title: string, model: string): Promise<void> {
	const items = await window.teez.sessions.transcript(workspaceId, sessionId);
	await useChats.getState().openChat(workspaceId, { agent: "claude", resume: sessionId, title, model, history: foldHistory(items).cards });
}

/**
 * Remote Control for a chat (the RC button, `/remote-control`, the tab menu):
 * it closes here (one process per session) and the same session reopens in a
 * terminal as `claude --resume <id> --remote-control`, so the Claude app on the
 * phone or claude.ai shows it with its whole history. The SDK session the chat
 * runs in has no `/remote-control` of its own, so this is the way in.
 * The chat module keeps a "Bring back" bar for it (see `bringBack`), and the
 * tab that takes over is a neighbour or a new Claude chat, never a chat of the
 * default agent opened to fill the gap.
 */
export async function continueOnPhone(workspaceId: string, chat: Chat): Promise<void> {
	const toast = useUi.getState().toast;
	if (!canRemoteControl(chat)) {
		toast("Remote Control needs a Claude chat that has run at least one turn.", "error");
		return;
	}
	if (chat.running) {
		toast("Wait until Claude finishes this turn, then hand the chat over.", "error");
		return;
	}
	const chats = useChats.getState();
	const neighbour = tabAfterHandover(chats.orderByWorkspace[workspaceId] ?? [], chat.chatId);
	// Something must be in front before this chat closes, or the panel fills the gap with the default agent.
	if (neighbour) chats.activate(workspaceId, neighbour);
	else await chats.openChat(workspaceId, { agent: "claude", model: chat.model });

	const { sessionId, title, model } = chat;
	useChats.getState().close(chat.chatId);
	await pause(HANDOVER_DELAY_MS);
	revealPanel("terminal");
	const started = await useTerminals.getState().open(workspaceId, "claude-resume-remote", undefined, sessionId);
	if (started) {
		usePhoneHandovers.getState().add({ workspaceId, sessionId, title, model });
		toast("On your phone: open the Claude app, then Code. Use Bring back above the chat tabs to continue here.");
		return;
	}
	// Nothing is running it now: bring the chat back here, history and all.
	await reopenHere(workspaceId, sessionId, title, model);
	toast("Could not hand the chat to your phone; it is back here.", "error");
}

/**
 * Takes a chat back from the phone: closes its Remote Control terminal (which
 * releases the session) and reopens it in the chat module with its history.
 */
export async function bringBack(handover: PhoneHandover): Promise<void> {
	const terminals = useTerminals.getState();
	const tab = terminals.tabs.find((t) => t.profile === "claude-resume-remote" && t.sessionId === handover.sessionId);
	if (tab) {
		terminals.close(tab.id);
		await pause(HANDOVER_DELAY_MS);
	}
	usePhoneHandovers.getState().remove(handover.sessionId);
	await reopenHere(handover.workspaceId, handover.sessionId, handover.title, handover.model);
}
