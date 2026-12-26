import type { PanelKind } from "./desks.ts";

/**
 * Panels that can move to a window of their own ("Move to new window"), for a
 * second monitor. Shared: the menus offer them, the main process refuses any
 * other window.
 */

export const POPOUT_KINDS: readonly PanelKind[] = ["chat", "terminal", "editor", "explorer", "search", "git", "sessions", "brain", "feed", "agents", "server", "automations"];

export const canPopOut = (panel: PanelKind): boolean => POPOUT_KINDS.includes(panel);

/** Why the menu's entry is greyed out, or null when the panel can move. */
export function popoutBlocked(panel: PanelKind, locked: boolean): string | null {
	// Its page is a native view laid over the main window: it cannot follow the panel out.
	if (panel === "browser") return "the browser stays in the main window";
	if (!canPopOut(panel)) return "this panel stays in the main window";
	return locked ? "the layout is locked" : null;
}

const PREFIX = "teez-popout:";

/** The window.open frame name of a panel's window; the main process lets no other name through. */
export const popoutFrameName = (panel: PanelKind): string => `${PREFIX}${panel}`;

export function popoutKindOf(frameName: string): PanelKind | null {
	return POPOUT_KINDS.find((panel) => popoutFrameName(panel) === frameName) ?? null;
}
