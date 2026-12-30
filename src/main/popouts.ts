import { readFileSync, writeFileSync } from "node:fs";
import { BrowserWindow, ipcMain, screen, type BrowserWindowConstructorOptions, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents, type WindowOpenHandlerResponse } from "electron";
import { isPanelKind, type PanelKind } from "../shared/desks.ts";
import { canPopOut, popoutFrameName, popoutKindOf } from "../shared/popouts.ts";
import { panelWindowChrome, removeWindowMenu, setWindowOverlay } from "./window-chrome.ts";
import { MIN_POPOUT, NO_POPOUTS, TICKET_MS, parsePopoutState, popoutAllowed, popoutBounds, type PopoutState, type PopoutTicket } from "./popout-window.ts";

/**
 * Panels in windows of their own, for a second monitor. The main window's page
 * opens a blank page of ours and draws the panel into it, so the new window
 * holds no bridge and runs no script: everything still goes through the main
 * window. This side only lets those windows through, places them, and closes
 * them in step with the main window.
 */

export type PopoutColors = { readonly background: string; readonly symbols: string };

export type PopoutDeps = {
	/** The blank page, as the main window must ask for it: a file:// URL, or the dev server's. */
	readonly url: string;
	readonly stateFile: string;
	readonly colors: () => PopoutColors;
	/** Hidden, for the dev capture. */
	readonly hidden: boolean;
	/** The main window's own link and navigation rules, for the panel's window. */
	readonly guard: (contents: WebContents, ownUrl: string) => void;
};

/** How long the page may take to bring the panel back before its window is closed anyway. */
const RETURN_MS = 2_000;
const BAR_HEIGHT = 32;

export class PopoutManager {
	private ticket: (PopoutTicket & { readonly restoring: boolean }) | null = null;
	private readonly windows = new Map<PanelKind, BrowserWindow>();
	private state: PopoutState;
	private covered = false;
	private readonly main: BrowserWindow;
	private readonly deps: PopoutDeps;

	constructor(main: BrowserWindow, deps: PopoutDeps) {
		this.main = main;
		this.deps = deps;
		this.state = this.load();
		main.webContents.on("did-create-window", (window, { frameName }) => this.adopt(window, frameName));
		// A reload (or a crash) of the page takes the panels' content with it; the page reopens them once it is back.
		main.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
			if (isMainFrame && !isSameDocument) this.closeAll();
		});
		main.webContents.on("render-process-gone", () => this.closeAll());
		main.on("closed", () => this.closeAll());
	}

	/** For the main window's setWindowOpenHandler: the options of a panel's window, or null when it is not one. */
	open(request: { readonly url: string; readonly frameName: string }): WindowOpenHandlerResponse | null {
		const ticket = this.ticket;
		const panel = popoutAllowed(request, ticket, Date.now());
		if (!panel || !ticket || this.windows.has(panel)) return null;
		// One ticket, one window.
		this.ticket = null;
		return { action: "allow", outlivesOpener: false, overrideBrowserWindowOptions: this.options(panel, ticket.restoring) };
	}

	private options(panel: PanelKind, restoring: boolean): BrowserWindowConstructorOptions {
		const bounds = popoutBounds({
			saved: this.state.places[panel]?.bounds ?? null,
			restoring,
			main: this.main.getNormalBounds(),
			workAreas: screen.getAllDisplays().map((display) => display.workArea),
		});
		const colors = this.deps.colors();
		return {
			...bounds,
			minWidth: MIN_POPOUT.width,
			minHeight: MIN_POPOUT.height,
			// Shown once the panel is drawn (popouts:ready).
			show: false,
			backgroundColor: colors.background,
			// Our bar with the system's own window buttons, so moving, snapping and maximising are the system's.
			...panelWindowChrome(process.platform, this.overlay(colors)),
			webPreferences: {
				contextIsolation: true,
				nodeIntegration: false,
				nodeIntegrationInSubFrames: false,
				sandbox: true,
				webviewTag: false,
				// Covered or minimised, its frames must keep coming: what is drawn in it is still running, and has to finish before the window goes.
				backgroundThrottling: false,
			},
		};
	}

	private overlay(colors: PopoutColors): { color: string; symbolColor: string; height: number } {
		return { color: colors.background, symbolColor: colors.symbols, height: BAR_HEIGHT };
	}

	private adopt(window: BrowserWindow, frameName: string): void {
		const panel = popoutKindOf(frameName);
		if (!panel) {
			window.destroy();
			return;
		}
		this.windows.set(panel, window);
		this.setOpen(panel, true);
		// The panel's code runs in the main window's page: minimised, that must keep running at full speed.
		this.throttle();
		// No menu: its Ctrl+R and Ctrl+W would act on this window behind the panel's back.
		removeWindowMenu(window);
		this.deps.guard(window.webContents, this.deps.url);

		// Hidden (the dev capture), it paints a frame only when asked; see dev-capture.ts.
		const pump = this.deps.hidden ? setInterval(() => window.isDestroyed() || window.webContents.invalidate(), 100) : null;
		let timer: NodeJS.Timeout | null = null;
		const keep = (): void => {
			if (window.isDestroyed()) return;
			this.state = { ...this.state, places: { ...this.state.places, [panel]: { bounds: window.getNormalBounds(), maximized: window.isMaximized() } } };
			this.save();
		};
		const later = (): void => {
			if (timer) clearTimeout(timer);
			timer = setTimeout(keep, 500);
		};
		window.on("resize", later);
		window.on("move", later);
		window.on("maximize", keep);
		window.on("unmaximize", keep);

		// Closing it brings the panel back first: its page still holds the panel's elements.
		let returning = false;
		window.on("close", (event) => {
			keep();
			if (this.main.isDestroyed() || this.main.webContents.isCrashed()) return;
			event.preventDefault();
			if (returning) return;
			returning = true;
			this.main.webContents.send("popouts:closing", panel);
			setTimeout(() => this.finish(panel, window), RETURN_MS);
		});
		window.on("closed", () => {
			if (timer) clearTimeout(timer);
			if (pump) clearInterval(pump);
			// Gone without the close above (a page can end its own window): the panel's elements outlive it, so it still comes back.
			if (this.windows.get(panel) === window) {
				this.windows.delete(panel);
				this.setOpen(panel, false);
				if (!this.main.isDestroyed()) this.main.webContents.send("popouts:closing", panel);
			}
			this.throttle();
		});
		window.on("app-command", (_event, command) => {
			if (command !== "browser-backward" && command !== "browser-forward") return;
			const point = screen.getCursorScreenPoint();
			const content = window.getContentBounds();
			this.main.webContents.send("nav:command", { direction: command === "browser-backward" ? "back" : "forward", x: point.x - content.x, y: point.y - content.y, panel });
		});
	}

	/** The panel is back in the main window (or closed): its window goes, and does not come back at the next start. */
	private finish(panel: PanelKind, window = this.windows.get(panel)): void {
		if (!window || window.isDestroyed()) return;
		this.windows.delete(panel);
		this.setOpen(panel, false);
		window.destroy();
	}

	/** The main window is going away: its panels' windows go too, and reopen at the next start. */
	private closeAll(): void {
		this.ticket = null;
		const open = [...this.windows.values()];
		this.windows.clear();
		for (const window of open) if (!window.isDestroyed()) window.destroy();
	}

	private throttle(): void {
		if (this.deps.hidden || this.main.isDestroyed()) return;
		this.main.webContents.setBackgroundThrottling(this.windows.size === 0 && !this.covered);
	}

	/** The startup animation covers the main window: it keeps drawing behind it, so it is all there when the cover fades. */
	setCovered(covered: boolean): void {
		this.covered = covered;
		this.throttle();
	}

	/** After a theme change: the window buttons follow. */
	recolor(): void {
		const colors = this.deps.colors();
		for (const window of this.windows.values()) {
			if (window.isDestroyed()) continue;
			window.setBackgroundColor(colors.background);
			setWindowOverlay(window, this.overlay(colors));
		}
	}

	/** Only the main window's own page; a frame inside it, or a panel's window, asks for nothing. */
	private fromMain(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
		return !this.main.isDestroyed() && event.sender === this.main.webContents && event.senderFrame === this.main.webContents.mainFrame;
	}

	private windowOf(event: IpcMainEvent, panel: unknown): BrowserWindow | undefined {
		const window = this.fromMain(event) && isPanelKind(panel) ? this.windows.get(panel) : undefined;
		return window && !window.isDestroyed() ? window : undefined;
	}

	prepare(event: IpcMainInvokeEvent, panel: unknown, restoring: unknown): { readonly url: string; readonly name: string } | null {
		if (!this.fromMain(event) || !isPanelKind(panel) || !canPopOut(panel) || this.windows.has(panel)) return null;
		this.ticket = { panel, url: this.deps.url, expiresAt: Date.now() + TICKET_MS, restoring: restoring === true };
		return { url: this.deps.url, name: popoutFrameName(panel) };
	}

	reopenable(event: IpcMainInvokeEvent): readonly PanelKind[] {
		return this.fromMain(event) ? this.state.open : [];
	}

	ready(event: IpcMainEvent, panel: unknown): void {
		const window = this.windowOf(event, panel);
		if (!window || this.deps.hidden) return;
		if (isPanelKind(panel) && this.state.places[panel]?.maximized) window.maximize();
		window.show();
	}

	done(event: IpcMainEvent, panel: unknown): void {
		if (!this.fromMain(event) || !isPanelKind(panel)) return;
		if (this.windows.has(panel)) this.finish(panel);
		else this.setOpen(panel, false);
	}

	/** A panel's window to the front, or the main window for null. */
	focus(event: IpcMainEvent, panel: unknown): void {
		const window = panel === null && this.fromMain(event) ? this.main : this.windowOf(event, panel);
		if (!window || this.deps.hidden) return;
		if (window.isMinimized()) window.restore();
		window.show();
		window.focus();
	}

	paste(event: IpcMainEvent, panel: unknown): void {
		this.windowOf(event, panel)?.webContents.paste();
	}

	private setOpen(panel: PanelKind, open: boolean): void {
		const others = this.state.open.filter((other) => other !== panel);
		if (!open && others.length === this.state.open.length) return;
		this.state = { ...this.state, open: open ? [...others, panel] : others };
		this.save();
	}

	private load(): PopoutState {
		try {
			return parsePopoutState(JSON.parse(readFileSync(this.deps.stateFile, "utf8")));
		} catch {
			return NO_POPOUTS;
		}
	}

	private save(): void {
		try {
			writeFileSync(this.deps.stateFile, JSON.stringify(this.state));
		} catch {
			// a missing userData folder is not worth failing over
		}
	}
}

/** Whether the user is in the app: in the main window, or in a panel's own. */
export const appIsFocused = (): boolean => BrowserWindow.getFocusedWindow() !== null;

/** The bridge's popout calls, answered by the manager of the main window there is now. */
export function registerPopoutIpc(current: () => PopoutManager | null): void {
	ipcMain.handle("popouts:prepare", (event, panel: unknown, restoring: unknown) => current()?.prepare(event, panel, restoring) ?? null);
	ipcMain.handle("popouts:reopenable", (event) => current()?.reopenable(event) ?? []);
	ipcMain.on("popouts:ready", (event, panel: unknown) => current()?.ready(event, panel));
	ipcMain.on("popouts:done", (event, panel: unknown) => current()?.done(event, panel));
	ipcMain.on("popouts:focus", (event, panel: unknown) => current()?.focus(event, panel));
}
