import { revealPanel, useDesk } from "../shell/dock-actions.ts";
import { useHelper } from "./helper.ts";

/** The TeezAI button and Ctrl+Shift+A: the Helper's panel when it is on the desk, else the drawer. */
export function toggleHelper(): void {
	if (useDesk.getState().open.includes("helper")) {
		useHelper.getState().close();
		revealPanel("helper");
		return;
	}
	useHelper.getState().toggle();
}
