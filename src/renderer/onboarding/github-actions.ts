import { revealPanel } from "../shell/dock-actions.ts";
import { activeWorkspaceIdOf, useSettings } from "../state/settings.ts";
import { useTerminals } from "../terminal/TerminalDock.tsx";
import { useUi } from "../state/ui.ts";

/**
 * gh runs in a terminal tab for anything interactive (sign in, sign out, a
 * new PR): gh prints its one-time code and opens the browser there, and
 * TeezOS never handles the token.
 */
export function openGhTerminal(profile: "gh-login" | "gh-logout" | "gh-pr-create", workspaceId?: string): boolean {
	const ui = useUi.getState();
	const id = workspaceId ?? activeWorkspaceIdOf(useSettings.getState().settings);
	if (!id) {
		ui.toast("Open a project folder first: gh runs in its terminal.", "error");
		return false;
	}
	revealPanel("terminal");
	void useTerminals.getState().open(id, profile);
	if (profile === "gh-login") {
		ui.toast(
			ui.dialog === "onboarding"
				? "GitHub sign-in opened in a terminal behind setup: finish setup, then follow it there."
				: "Follow gh in the terminal: copy the one-time code, then approve in the browser.",
			"info",
		);
	}
	return true;
}
