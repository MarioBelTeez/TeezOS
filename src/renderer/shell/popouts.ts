import type { PanelKind } from "../../shared/desks.ts";
import { popoutBlocked } from "../../shared/popouts.ts";
import { useSettings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { PANEL_LABEL, isAllowed, returnToDesk, takeOffDesk } from "./dock-actions.ts";
import { enterWindow, isPopped, leaveWindow, openPanelWindow, unpark, usePlaces } from "./popout-store.ts";
import { activeWindow } from "./windows.ts";

/** "Move to new window" and back: a panel on a second monitor, with everything in it as it was. */

const opening = new Set<PanelKind>();

/** Moves a panel to its own window. `restoring`: reopened at a start, back where it was. */
export async function moveToNewWindow(panel: PanelKind, restoring = false): Promise<boolean> {
	if (isPopped(panel)) {
		window.teez.popouts.focus(panel);
		return true;
	}
	const blocked = popoutBlocked(panel, !restoring && (useSettings.getState().settings?.layout.locked ?? false));
	if (blocked) {
		useUi.getState().toast(`${PANEL_LABEL[panel]} cannot move: ${blocked}.`, "error");
		return false;
	}
	if (!isAllowed(panel) || opening.has(panel)) return false;
	opening.add(panel);
	const onDesk = (): boolean => usePlaces.getState().slots[panel] !== undefined;
	const wasOnDesk = onDesk();
	try {
		const parts = await openPanelWindow(panel, PANEL_LABEL[panel], restoring);
		if (!parts) {
			if (!restoring) useUi.getState().toast(`${PANEL_LABEL[panel]} could not open in a new window.`, "error");
			return false;
		}
		// While the window opened, its module may have been turned off or its tab closed.
		if (!isAllowed(panel) || (wasOnDesk && !onDesk())) {
			parts.close();
			return false;
		}
		// Into the window first: the content must have a place when the desk lets go of it.
		enterWindow(panel, parts);
		takeOffDesk(panel);
		return true;
	} finally {
		opening.delete(panel);
	}
}

/** Brings a panel back to the desk, where it was if that is still there. */
export function moveBack(panel: PanelKind): void {
	if (!isPopped(panel)) return;
	leaveWindow(panel, true);
	if (!returnToDesk(panel)) unpark(panel);
}

/** At a start: the panels that were in their own window open there again; one that cannot is back on the desk. */
async function reopen(): Promise<void> {
	for (const panel of await window.teez.popouts.reopenable()) {
		if (await moveToNewWindow(panel, true)) continue;
		window.teez.popouts.done(panel);
		returnToDesk(panel);
	}
}

let started = false;

/** Once the desk is there. The returned function stops listening. */
export function installPopouts(): () => void {
	const offClosing = window.teez.popouts.onClosing((panel) => {
		if (isPopped(panel)) moveBack(panel);
		else window.teez.popouts.done(panel);
	});
	// Settings and dialogs open in the main window: bring it forward when asked for from a panel's window.
	const offUi = useUi.subscribe((state, previous) => {
		const opened = (state.viewAsked !== previous.viewAsked && state.view === "settings") || (state.dialog !== previous.dialog && state.dialog !== null);
		if (opened && activeWindow() !== window) window.teez.popouts.focus(null);
	});
	if (!started) {
		started = true;
		void reopen();
	}
	return () => {
		offClosing();
		offUi();
	};
}

/** Which panel's window this is, if it is one. */
export function panelOfWindow(win: Window): PanelKind | null {
	const entry = Object.entries(usePlaces.getState().popped).find(([, parts]) => parts.win === win);
	return entry ? (entry[0] as PanelKind) : null;
}
