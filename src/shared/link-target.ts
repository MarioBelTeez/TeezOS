const MAX_BROWSER_LINK = 2048;

/**
 * Where a web link clicked in the app window opens, from Electron's window-open
 * disposition. A left click stays in the Browser panel; a middle click or
 * Ctrl+click ("background-tab") and Shift+click ("new-window") leave for the
 * system browser.
 */
export function linkDestination(disposition: string, url: string, inBrowser: boolean): "app" | "system" {
	if (!inBrowser || url.length > MAX_BROWSER_LINK) return "system";
	return disposition === "new-window" || disposition === "background-tab" ? "system" : "app";
}
