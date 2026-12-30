import type { SessionAgent, SessionSummary } from "../../main/sessions/history.ts";
import { useChats } from "../state/chats.ts";
import { useSettings } from "../state/settings.ts";
import { clipboardHere, confirmHere } from "../shell/windows.ts";
import { useUi } from "../state/ui.ts";
import { revealPanel } from "../shell/dock-actions.ts";
import { foldHistory } from "./reduce.ts";
import { sessionOwner, sessionOwners } from "./session-owners.ts";
import { trash } from "../platform.ts";

/** Past-session actions shared by the Past sessions panel and the chat tabs. */

/** Fired after a session is deleted, so lists showing it reload. */
export const SESSIONS_CHANGED = "teez:sessions-changed";
/** A head start for a closed chat's Claude process to let go of the file; the main process retries after. */
const RELEASE_MS = 300;

/**
 * Opens a past session in a new chat tab and continues it with its full
 * context. An Orchestrator's session reopens as an Orchestrator chat, so it
 * gets the `teezos` command back.
 */
export async function openPastSession(
	workspaceId: string,
	session: Pick<SessionSummary, "id" | "title"> & { readonly agent?: SessionAgent; readonly role?: SessionSummary["role"]; readonly model?: string },
): Promise<void> {
	const agent: SessionAgent = session.agent ?? "claude";
	await useChats.getState().restoreTabs(workspaceId);
	const chats = useChats.getState();
	const existing = sessionOwner(Object.values(chats.chats), workspaceId, session.id, agent);
	if (existing) {
		chats.activate(workspaceId, existing);
		revealPanel("chat");
		return;
	}
	const items = await window.teez.sessions.transcript(workspaceId, session.id, agent);
	const settings = useSettings.getState().settings;
	const model = agent === "codex" ? (session.model ?? "") : settings ? (agent === "agy" ? settings.agent.agyModel : settings.agent.claudeModel) : undefined;
	await useChats.getState().openChat(workspaceId, {
		agent,
		resume: session.id,
		title: session.title,
		history: foldHistory(items).cards,
		...(model ? { model } : {}),
		...(session.role === "lead" ? { lead: true } : {}),
	});
	revealPanel("chat");
}

/**
 * Asks, then moves the session to the Recycle Bin. Open tabs of it close
 * first; a tab still working blocks it. True when it was deleted.
 */
export async function deletePastSession(
	workspaceId: string,
	sessionId: string,
	title: string,
	agent: SessionAgent = "claude",
): Promise<boolean> {
	const ui = useUi.getState();
	const chats = useChats.getState();
	const owners = sessionOwners(Object.values(chats.chats), workspaceId, sessionId, agent);
	if (owners.busy) {
		ui.toast("That session is still working in a chat tab. Stop it or wait, then delete it.", "error");
		return false;
	}
	if (!confirmHere(`Delete “${title}”?\n\nIt goes to the ${trash}, so it can be restored from there.`)) return false;
	if (owners.idle.length > 0) {
		for (const chatId of owners.idle) chats.close(chatId);
		await new Promise((resolve) => setTimeout(resolve, RELEASE_MS));
	}
	const result = await window.teez.sessions.remove(workspaceId, sessionId, agent);
	if (result === "busy") {
		ui.toast("That session file is still open in another program (a terminal or VS Code?). Close it there, then delete again.", "error");
		return false;
	}
	if (result === "missing") {
		// Already gone (deleted elsewhere): drop it from the lists all the same.
		window.dispatchEvent(new CustomEvent(SESSIONS_CHANGED, { detail: { workspaceId, sessionId } }));
		ui.toast("That session was already gone.", "info");
		return false;
	}
	window.dispatchEvent(new CustomEvent(SESSIONS_CHANGED, { detail: { workspaceId, sessionId } }));
	ui.toast(`Session moved to the ${trash}.`, "success");
	return true;
}

export function copyText(text: string, what: string): void {
	void clipboardHere().writeText(text).then(
		() => useUi.getState().toast(`${what} copied.`, "success"),
		() => useUi.getState().toast(`Could not copy the ${what.toLowerCase()}.`, "error"),
	);
}
