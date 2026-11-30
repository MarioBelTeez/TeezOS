import { useChats, type Chat } from "../state/chats.ts";
import { useUi } from "../state/ui.ts";
import { revealPanel } from "../shell/dock-actions.ts";
import { useTerminals } from "../terminal/TerminalDock.tsx";
import { foldHistory } from "./reduce.ts";

/** How long the app's Claude process gets to let go of a session before the CLI takes it. */
const HANDOVER_DELAY_MS = 1500;

/** Only a Claude chat that has run a turn has a session file the CLI can resume. */
export function canRemoteControl(chat: Chat | null | undefined): chat is Chat {
	return !!chat && chat.agent === "claude" && chat.sessionId !== "";
}

/**
 * Remote Control for a chat (the RC button, `/remote-control`, the tab menu):
 * it closes here (one process per session) and the same session reopens in a
 * terminal as `claude --resume <id> --remote-control`, so the Claude app on the
 * phone or claude.ai shows it with its whole history. The SDK session the chat
 * runs in has no `/remote-control` of its own, so this is the way in. Taking it
 * back = close that terminal tab, then open it from Past sessions.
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
	const sessionId = chat.sessionId;
	useChats.getState().close(chat.chatId);
	// Let the app's own Claude process release the session before the CLI resumes it.
	await new Promise((resolve) => setTimeout(resolve, HANDOVER_DELAY_MS));
	revealPanel("terminal");
	const started = await useTerminals.getState().open(workspaceId, "claude-resume-remote", undefined, sessionId);
	if (started) {
		toast("Open the Claude app, then Code: the chat is there as TeezOS. To take it back, close that terminal tab and open it from Past sessions.");
		return;
	}
	// Nothing is running it now: bring the chat back here, history and all.
	const items = await window.teez.sessions.transcript(workspaceId, sessionId);
	await useChats.getState().openChat(workspaceId, { agent: "claude", resume: sessionId, title: chat.title, model: chat.model, history: foldHistory(items).cards });
	toast("Could not hand the chat to your phone; it is back here.", "error");
}
