import { ipcMain, powerMonitor, powerSaveBlocker, type BrowserWindow } from "electron";
import { MIRROR_DEFAULT_URL } from "../../shared/mirror.ts";
import type { MirrorBridge } from "../mirror/bridge.ts";
import { MirrorClient, type MirrorState } from "../mirror/client.ts";
import { newMirrorToken, pushMirrorToken } from "../mirror/setup.ts";
import type { SecretStore } from "../settings/secrets.ts";
import type { SettingsStore } from "../settings/store.ts";

/**
 * Phone mirror on the PC: runs the client while Settings → Chat → Phone mirror
 * is on and a token exists, keeps the PC awake while a mirrored chat is
 * working, and tells the window how the connection is doing.
 */

/** Nobody has touched the PC for this long: count it as away, so the phone gets pushes. */
const IDLE_AWAY_SECONDS = 120;
const AWAKE_CHECK_MS = 10_000;

export type MirrorStatusReply = { readonly enabled: boolean; readonly hasToken: boolean; readonly state: MirrorState };

export function registerMirrorIpc(store: SettingsStore, secrets: SecretStore, bridge: MirrorBridge, getWindow: () => BrowserWindow | null): () => void {
	let client: MirrorClient | null = null;
	let state: MirrorState = { status: "off", detail: "" };
	let blocker: number | null = null;

	const send = (channel: string, payload: unknown): void => {
		const window = getWindow();
		if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
	};
	const setState = (next: MirrorState): void => {
		state = next;
		send("mirror:state", next);
	};
	const isAway = (): boolean => {
		const window = getWindow();
		if (!window || window.isDestroyed() || !window.isFocused() || window.isMinimized()) return true;
		return powerMonitor.getSystemIdleTime() >= IDLE_AWAY_SECONDS;
	};

	const stopClient = (): void => {
		client?.stop();
		client = null;
		setState({ status: "off", detail: "" });
	};
	const startClient = (): void => {
		const token = secrets.get("mirror");
		if (!token) {
			setState({ status: "error", detail: "Not set up yet: press Set up below." });
			return;
		}
		client = new MirrorClient({ bridge, url: process.env["TEEZ_PHONE_URL"]?.trim() || MIRROR_DEFAULT_URL, token, isAway, onState: setState });
		client.start();
	};
	const enabled = (): boolean => store.get().modules.chat.phoneMirror;
	const apply = (): void => {
		if (enabled() && !client) startClient();
		else if (!enabled() && client) stopClient();
	};
	const restart = (): void => {
		stopClient();
		apply();
	};

	// Keep the PC from sleeping while the phone is following a chat that is working.
	const awake = setInterval(() => {
		const wanted = state.status === "connected" && bridge.anyRunning();
		if (wanted && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
		else if (!wanted && blocker !== null) {
			powerSaveBlocker.stop(blocker);
			blocker = null;
		}
	}, AWAKE_CHECK_MS);

	const offSettings = store.onChange(apply);
	apply();

	ipcMain.handle("mirror:status", (): MirrorStatusReply => ({ enabled: enabled(), hasToken: secrets.has("mirror"), state }));

	ipcMain.handle("mirror:setup", async (): Promise<{ ok: boolean; message: string }> => {
		const token = newMirrorToken();
		const pushed = await pushMirrorToken(token);
		if (!pushed.ok) return pushed;
		try {
			secrets.set("mirror", token);
		} catch (error) {
			return { ok: false, message: error instanceof Error ? error.message : "Could not save the token on this PC." };
		}
		restart();
		return pushed;
	});

	return () => {
		clearInterval(awake);
		if (blocker !== null) powerSaveBlocker.stop(blocker);
		offSettings();
		client?.stop();
		ipcMain.removeHandler("mirror:status");
		ipcMain.removeHandler("mirror:setup");
	};
}
