import { useCallback, useEffect, useState } from "react";
import type { MirrorState, MirrorStatus } from "../../../preload/index.ts";
import { useSettings } from "../../state/settings.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Note, Row, Section, Toggle } from "./controls.tsx";

/** What the connection is doing, in a few words. */
export function mirrorStateLabel(state: MirrorState, enabled: boolean, hasToken: boolean): string {
	if (!enabled) return "Off.";
	if (!hasToken) return "Not set up yet: press Set up.";
	switch (state.status) {
		case "connected":
			return "Connected. Your open chats show on TeezOS Phone under PC.";
		case "connecting":
			return "Connecting to the phone server…";
		case "error":
			return state.detail || "Not connected.";
		case "off":
			return "Starting…";
	}
}

/**
 * Settings → Chat → Phone mirror: watch and continue the PC's chats from
 * TeezOS Phone. Off by default; Set up makes a token for this PC and puts it
 * on the phone server over SSH (host pve), so the server knows it is this PC.
 */
export function PhoneMirrorSection(): React.JSX.Element | null {
	const enabled = useSettings((s) => s.settings?.modules.chat.phoneMirror);
	const setModules = useSettings((s) => s.setModules);
	const [status, setStatus] = useState<MirrorStatus | null>(null);
	const [busy, setBusy] = useState(false);

	const refresh = useCallback((): void => {
		void window.teez.phone.mirrorStatus().then(setStatus, () => undefined);
	}, []);

	useEffect(() => {
		refresh();
		return window.teez.phone.onMirrorState((state) => setStatus((current) => (current ? { ...current, state } : current)));
	}, [refresh]);
	// The toggle changes the setting in main; ask again so hasToken and enabled are fresh.
	useEffect(refresh, [enabled, refresh]);

	const setup = useCallback((): void => {
		setBusy(true);
		window.teez.phone
			.setupMirror()
			.then(
				(result) => {
					useUi.getState().toast(result.message, result.ok ? "info" : "error");
					if (result.ok && !enabled) setModules({ chat: { phoneMirror: true } });
				},
				(e: unknown) => useUi.getState().toast(`Could not set up Phone mirror: ${e instanceof Error ? e.message : String(e)}`, "error"),
			)
			.finally(() => {
				setBusy(false);
				refresh();
			});
	}, [enabled, setModules, refresh]);

	if (enabled === undefined) return null;
	return (
		<Section title="Phone mirror">
			<Row label="Show this PC's chats on the phone" hint="Watch a running chat, reply, stop it and answer approvals from TeezOS Phone. The chat keeps running here, with this PC's permissions.">
				<Toggle value={enabled} label="Show this PC's chats on the phone" onChange={(phoneMirror) => setModules({ chat: { phoneMirror } })} />
			</Row>
			<Row label="Status" hint={status ? mirrorStateLabel(status.state, enabled, status.hasToken) : "…"}>
				<Button disabled={busy} onClick={setup}>
					{status?.hasToken ? "Set up again" : "Set up"}
				</Button>
			</Row>
			<Note>
				Set up makes a new key for this PC and copies it to the phone server over SSH (host pve); it is never shown here. The PC connects out over
				Tailscale, so nothing on this PC is opened to the network. The phone can only send messages, stop a chat and answer approvals: it cannot change
				a chat's permissions, model or folder. While a chat the phone can see is working, this PC does not go to sleep.
			</Note>
		</Section>
	);
}
