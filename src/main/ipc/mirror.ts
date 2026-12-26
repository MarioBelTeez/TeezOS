import { ipcMain, powerMonitor, powerSaveBlocker, type BrowserWindow } from "electron";
import { appIsFocused } from "../popouts.ts";
import { manualTokenCommand, PHONE_TOKEN_FILE } from "../../shared/phone-server.ts";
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
/** Manual setup: this PC's token and the lines that put it on the phone server. */
export type MirrorTokenReply = { readonly token: string; readonly file: string; readonly command: string };

const NO_URL = "No phone server set: enter its URL below.";

export function registerMirrorIpc(store: SettingsStore, secrets: SecretStore, bridge: MirrorBridge, getWindow: () => BrowserWindow | null): () => void {
	let client: MirrorClient | null = null;
	/** The URL the running client dials: a change in Settings restarts it. */
	let clientUrl = "";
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
		if (!window || window.isDestroyed() || !appIsFocused()) return true;
		return powerMonitor.getSystemIdleTime() >= IDLE_AWAY_SECONDS;
	};

	// TEEZ_PHONE_URL (documented in docs/getting-started.md) still wins over the setting.
	const url = (): string => process.env["TEEZ_PHONE_URL"]?.trim() || store.get().modules.chat.phoneUrl;
	const stopClient = (): void => {
		client?.stop();
		client = null;
		clientUrl = "";
		setState({ status: "off", detail: "" });
	};
	const startClient = (): void => {
		const token = secrets.get("mirror");
		const target = url();
		if (!target || !token) {
			setState({ status: "error", detail: !target ? NO_URL : "Not set up yet: press Set up below." });
			return;
		}
		clientUrl = target;
		client = new MirrorClient({ bridge, url: target, token, isAway, onState: setState });
		client.start();
	};
	const enabled = (): boolean => store.get().modules.chat.phoneMirror;
	/** On every settings change: off stops it; on starts it, or restarts it when the URL changed (or it could not start before). */
	const apply = (): void => {
		if (!enabled()) {
			if (client || state.status !== "off") stopClient();
			return;
		}
		if (client && clientUrl === url()) return;
		if (client) stopClient();
		startClient();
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
		const { phoneSsh, phoneCt } = store.get().modules.chat;
		if (!phoneSsh) return { ok: false, message: "No SSH host is set: use Show token and put it on the phone server by hand." };
		const token = newMirrorToken();
		const pushed = await pushMirrorToken(token, undefined, phoneSsh, phoneCt);
		if (!pushed.ok) return pushed;
		try {
			secrets.set("mirror", token);
		} catch (error) {
			return { ok: false, message: error instanceof Error ? error.message : "Could not save the token on this PC." };
		}
		restart();
		return pushed;
	});

	// Manual setup: the window shows this PC's token (made now if there is none) to copy onto the server.
	ipcMain.handle("mirror:token", (): MirrorTokenReply => {
		let token = secrets.get("mirror");
		if (!token) {
			token = newMirrorToken();
			secrets.set("mirror", token);
			restart();
		}
		return { token, file: PHONE_TOKEN_FILE, command: manualTokenCommand(token) };
	});

	return () => {
		clearInterval(awake);
		if (blocker !== null) powerSaveBlocker.stop(blocker);
		offSettings();
		client?.stop();
		ipcMain.removeHandler("mirror:status");
		ipcMain.removeHandler("mirror:setup");
		ipcMain.removeHandler("mirror:token");
	};
}
