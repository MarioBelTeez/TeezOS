import { join } from "node:path";
import { BrowserWindow, ipcMain, screen, systemPreferences, type IpcMainEvent, type Rectangle } from "electron";
import { startupAnimationInfo, startupQuery, type StartupAnimationId, type StartupRequest, type StartupSettings } from "../../shared/startup-experience.ts";
import type { Logger } from "../logger.ts";
import { FADE_MS, HANDOVER_START, HOLD_LIMIT_MS, START_LIMIT_MS, fadeOpacity, frameReport, handoverStep, type HandoverState } from "./handover.ts";

/**
 * The startup animation's own full-screen window. The app loads behind it in
 * its own window and process, at its usual size and place: loading cannot make
 * the animation stutter, the animation cannot slow or break the app, and
 * nothing moves when it fades away. All its memory goes when it closes.
 */

export type StartupOptions = {
	readonly settings: StartupSettings;
	readonly animation?: StartupAnimationId;
	readonly background: string;
	readonly preview: boolean;
	/** Where the main window is or will be: the animation plays on that screen. */
	readonly near: Rectangle | null;
	readonly logger: Logger;
	/** It is about to fade: what is behind must be drawn and awake. */
	readonly onClosed: () => void;
};

const less = (): boolean => {
	try {
		return systemPreferences.getAnimationSettings().prefersReducedMotion;
	} catch {
		return false;
	}
};

export class StartupWindow {
	readonly #window: BrowserWindow;
	readonly #options: StartupOptions;
	#state: HandoverState = HANDOVER_START;
	#leaving = false;
	#closed = false;
	#timer: NodeJS.Timeout | null = null;
	#fade: NodeJS.Timeout | null = null;
	readonly #seconds: number;

	constructor(options: StartupOptions) {
		this.#options = options;
		const { settings, background, preview, near, logger } = options;
		const animation = options.animation ?? settings.animation;
		this.#seconds = startupAnimationInfo(animation).duration;
		const display = near ? screen.getDisplayMatching(near) : screen.getPrimaryDisplay();
		this.#window = new BrowserWindow({
			...display.bounds,
			title: "TeezOS",
			frame: false,
			// Windows leaves the taskbar's strip free under a frameless window made full screen; there it is sized by hand below.
			fullscreen: process.platform !== "win32",
			thickFrame: false,
			resizable: false,
			skipTaskbar: true,
			show: false,
			backgroundColor: background,
			webPreferences: {
				preload: join(import.meta.dirname, "../preload/startup.cjs"),
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
				backgroundThrottling: false,
			},
		});
		this.#window.removeMenu();
		// Above the taskbar too.
		this.#window.setAlwaysOnTop(true, "screen-saver");
		if (process.platform === "win32") this.#window.setBounds(display.bounds);
		// Shown before its page is there, in the colour the animation starts from: no flash, and full screen from the first moment.
		this.#window.show();
		const contents = this.#window.webContents;
		contents.setWindowOpenHandler(() => ({ action: "deny" }));
		contents.on("will-navigate", (event) => event.preventDefault());
		contents.on("render-process-gone", (_event, details) => this.#giveUp(`its process ended (${details.reason})`));
		contents.on("did-fail-load", (_event, code, description) => this.#giveUp(`its page did not load (${code} ${description})`));
		this.#window.on("closed", () => this.#end());

		ipcMain.on("startup:playing", this.#onPlaying);
		ipcMain.on("startup:done", this.#onDone);
		ipcMain.on("startup:problem", this.#onProblem);

		// In a preview the app is already there.
		if (preview) this.#state = { ...this.#state, ready: true };
		this.#limit(START_LIMIT_MS, "it did not start in time");

		const request: StartupRequest = { animation, volume: settings.sound ? settings.volume : 0, background, still: less(), preview };
		const query = startupQuery(request);
		const devServer = process.env["ELECTRON_RENDERER_URL"];
		const loading = devServer
			? this.#window.loadURL(`${new URL("/startup.html", devServer).href}?${new URLSearchParams(query)}`)
			: this.#window.loadFile(join(import.meta.dirname, "../renderer/startup.html"), { query });
		loading.catch((error: unknown) => logger.warn(`Startup animation: ${String(error)}`));
	}

	get active(): boolean {
		return !this.#closed;
	}

	/** The app's window has just been shown behind: keys and clicks still come here, to skip. */
	keepFront(): void {
		if (this.#closed || this.#leaving) return;
		this.#window.moveTop();
		this.#window.focus();
	}

	/** The app has drawn its interface. */
	appReady(): void {
		this.#state = { ...this.#state, ready: true };
		this.#step();
	}

	close(): void {
		if (!this.#window.isDestroyed()) this.#window.destroy();
	}

	#mine(event: IpcMainEvent): boolean {
		return !this.#window.isDestroyed() && event.sender === this.#window.webContents;
	}

	readonly #onPlaying = (event: IpcMainEvent): void => {
		if (!this.#mine(event)) return;
		this.#limit(this.#seconds * 1000 + HOLD_LIMIT_MS, "the app took too long to load");
	};

	readonly #onDone = (event: IpcMainEvent, raw: unknown): void => {
		if (!this.#mine(event) || this.#state.over) return;
		const result = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const skipped = result["skipped"] === true;
		const frames = Array.isArray(result["frames"]) ? result["frames"].filter((f): f is number => typeof f === "number") : [];
		this.#options.logger.info(`Startup animation ${skipped ? "skipped" : "played"}: ${frameReport(frames)}.`);
		this.#state = { ...this.#state, over: true, skipped };
		this.#step();
	};

	readonly #onProblem = (event: IpcMainEvent, message: unknown): void => {
		if (this.#mine(event)) this.#options.logger.warn(`Startup animation fell back to the still logo: ${String(message).slice(0, 300)}`);
	};

	#step(): void {
		if (this.#closed || this.#leaving) return;
		const step = handoverStep(this.#state);
		if (step === "leave") this.#leave(this.#state.skipped ? FADE_MS.skip : FADE_MS.end);
		else if (step === "hold") {
			this.#limit(HOLD_LIMIT_MS, "the app took too long to load");
			// After a full run the last frame already is the still logo.
			if (this.#state.skipped) this.#window.webContents.send("startup:hold");
		}
	}

	#leave(duration: number): void {
		if (this.#leaving || this.#window.isDestroyed()) return;
		this.#leaving = true;
		this.#limit(duration + 1500, "its fade did not end");
		this.#window.setIgnoreMouseEvents(true);
		this.#window.webContents.send("startup:leave", duration);
		const start = performance.now();
		// Systems without window opacity (Linux) ignore it: the last frame is the app's background, so the cut is mild.
		this.#fade = setInterval(() => {
			const elapsed = performance.now() - start;
			if (elapsed >= duration) this.close();
			else if (!this.#window.isDestroyed()) this.#window.setOpacity(fadeOpacity(elapsed, duration));
		}, 7);
	}

	#limit(milliseconds: number, reason: string): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => this.#giveUp(reason), milliseconds);
	}

	#giveUp(reason: string): void {
		if (this.#closed) return;
		this.#options.logger.warn(`Startup animation closed early: ${reason}.`);
		this.close();
	}

	#end(): void {
		if (this.#closed) return;
		this.#closed = true;
		if (this.#timer) clearTimeout(this.#timer);
		if (this.#fade) clearInterval(this.#fade);
		ipcMain.off("startup:playing", this.#onPlaying);
		ipcMain.off("startup:done", this.#onDone);
		ipcMain.off("startup:problem", this.#onProblem);
		this.#options.onClosed();
	}
}
