import type { BrowserWindowConstructorOptions } from "electron";

/**
 * How each window is framed on each system. The title bar is drawn by the app;
 * on macOS the system's own three buttons stay, because they carry the green
 * button's menu and full screen, and the app's bar leaves room for them.
 * Several window calls exist on some systems only (Electron throws on a
 * missing method), so which ones apply is decided here.
 */

type Options = Pick<
	BrowserWindowConstructorOptions,
	"frame" | "titleBarStyle" | "titleBarOverlay" | "trafficLightPosition" | "fullscreen" | "fullscreenable" | "enableLargerThanScreen" | "hasShadow"
>;

/** The app's bar is 40 px high and a panel window's 32; the macOS buttons are about 14. */
const MAIN_LIGHTS = { x: 14, y: 13 };
const PANEL_LIGHTS = { x: 12, y: 9 };

export function mainWindowChrome(platform: NodeJS.Platform): Options {
	return platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: MAIN_LIGHTS } : { frame: false };
}

type Overlay = { readonly color: string; readonly symbolColor: string; readonly height: number };

/** A panel's own window: the app's bar with the system's window buttons in it. */
export function panelWindowChrome(platform: NodeJS.Platform, overlay: Overlay): Options {
	return platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: PANEL_LIGHTS } : { titleBarStyle: "hidden", titleBarOverlay: overlay };
}

/**
 * The startup animation covers its whole screen. Windows leaves the taskbar's
 * strip free under a frameless window made full screen, and macOS would slide
 * to a full-screen space of its own; both are sized to the screen by hand
 * instead (macOS needs leave to go over the menu bar). Linux goes full screen.
 */
export function startupWindowChrome(platform: NodeJS.Platform): Options & { readonly byHand: boolean } {
	if (platform === "win32") return { frame: false, fullscreen: false, byHand: true };
	if (platform === "darwin") return { frame: false, fullscreenable: false, enableLargerThanScreen: true, hasShadow: false, byHand: true };
	return { frame: false, fullscreen: true, byHand: false };
}

/** The menu bar belongs to the window on Windows and Linux, and to the app on macOS, where windows have none to remove. */
export function removeWindowMenu(window: { removeMenu?: () => void }, platform: NodeJS.Platform = process.platform): void {
	if (platform !== "darwin") window.removeMenu?.();
}

/** Recolours the window buttons; macOS draws its own. */
export function setWindowOverlay(window: { setTitleBarOverlay?: (overlay: Overlay) => void }, overlay: Overlay, platform: NodeJS.Platform = process.platform): void {
	if (platform !== "darwin") window.setTitleBarOverlay?.(overlay);
}

