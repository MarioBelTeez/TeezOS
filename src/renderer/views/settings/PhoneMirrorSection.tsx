import { useCallback, useEffect, useState } from "react";
import type { MirrorState, MirrorStatus, MirrorToken } from "../../../preload/index.ts";
import { isContainerId, isSshAlias, normalizePhoneUrl } from "../../../shared/phone-server.ts";
import { useSettings } from "../../state/settings.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Note, Row, Section, Toggle } from "./controls.tsx";

const inputClass = "min-w-0 bg-surface px-2 py-1 font-mono text-[11.5px] text-text outline-none ring-1 ring-border focus:glow";

/** What the connection is doing, in a few words. */
export function mirrorStateLabel(state: MirrorState, enabled: boolean, hasToken: boolean, url = "x"): string {
	if (!enabled) return "Off.";
	if (!url) return "No phone server set: enter its URL below.";
	if (!hasToken) return "Not set up yet: press Set up, or Show token to do it by hand.";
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

/** A text setting saved on Enter or leaving the field, refused (and put back) when `parse` says no. */
function TextSetting({ value, label, placeholder, width, parse, onSave }: {
	readonly value: string;
	readonly label: string;
	readonly placeholder: string;
	readonly width: string;
	readonly parse: (raw: string) => string | null;
	readonly onSave: (value: string) => void;
}): React.JSX.Element {
	const [draft, setDraft] = useState(value);
	const [bad, setBad] = useState(false);
	useEffect(() => setDraft(value), [value]);
	const save = (): void => {
		const parsed = parse(draft);
		setBad(parsed === null);
		if (parsed === null) return;
		setDraft(parsed);
		if (parsed !== value) onSave(parsed);
	};
	return (
		<input
			value={draft}
			aria-label={label}
			aria-invalid={bad}
			placeholder={placeholder}
			spellCheck={false}
			onChange={(event) => {
				setDraft(event.target.value);
				setBad(false);
			}}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
			className={`${inputClass} ${width} ${bad ? "ring-red" : ""}`}
		/>
	);
}

/**
 * Settings → Chat → Phone mirror: watch and continue the PC's chats from
 * TeezOS Phone. Off by default. The PC dials the phone server at the URL set
 * here. Set up makes a token for this PC and puts it on the server over SSH
 * (a Proxmox host and container); without an SSH host, Show token gives the
 * token and the lines to put it on the server by hand.
 */
export function PhoneMirrorSection(): React.JSX.Element | null {
	const chat = useSettings((s) => s.settings?.modules.chat);
	const setModules = useSettings((s) => s.setModules);
	const [status, setStatus] = useState<MirrorStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [manual, setManual] = useState<MirrorToken | null>(null);
	const enabled = chat?.phoneMirror;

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
					if (result.ok) {
						setManual(null);
						if (!enabled) setModules({ chat: { phoneMirror: true } });
					}
				},
				(e: unknown) => useUi.getState().toast(`Could not set up Phone mirror: ${e instanceof Error ? e.message : String(e)}`, "error"),
			)
			.finally(() => {
				setBusy(false);
				refresh();
			});
	}, [enabled, setModules, refresh]);

	const showToken = useCallback((): void => {
		if (manual) return setManual(null);
		window.teez.phone.mirrorToken().then(
			(token) => {
				setManual(token);
				refresh();
			},
			(e: unknown) => useUi.getState().toast(`Could not read the token: ${e instanceof Error ? e.message : String(e)}`, "error"),
		);
	}, [manual, refresh]);

	const copy = (text: string, what: string): void => {
		void navigator.clipboard.writeText(text).then(
			() => useUi.getState().toast(`${what} copied.`, "info"),
			() => useUi.getState().toast("Could not copy.", "error"),
		);
	};

	if (!chat || enabled === undefined) return null;
	return (
		<Section title="Phone mirror">
			<Row label="Show this PC's chats on the phone" hint="Watch a running chat, reply, stop it and answer approvals from TeezOS Phone. The chat keeps running here, with this PC's permissions.">
				<Toggle value={enabled} label="Show this PC's chats on the phone" onChange={(phoneMirror) => setModules({ chat: { phoneMirror } })} />
			</Row>
			<Row label="Phone server URL" hint="Where this PC reaches your TeezOS Phone server, e.g. https://teez-phone.your-tailnet.ts.net. https only.">
				<TextSetting value={chat.phoneUrl} label="Phone server URL" placeholder="https://…" width="w-80" parse={normalizePhoneUrl} onSave={(phoneUrl) => setModules({ chat: { phoneUrl } })} />
			</Row>
			<Row label="One-click setup" hint="An SSH host (from ~/.ssh/config) for the Proxmox box running the phone server, and its container. Empty host: set up by hand with Show token.">
				<TextSetting
					value={chat.phoneSsh}
					label="SSH host"
					placeholder="SSH host"
					width="w-28"
					parse={(raw) => (raw.trim() === "" ? "" : isSshAlias(raw.trim()) ? raw.trim() : null)}
					onSave={(phoneSsh) => setModules({ chat: { phoneSsh } })}
				/>
				<TextSetting
					value={String(chat.phoneCt)}
					label="Container ID"
					placeholder="104"
					width="w-20"
					parse={(raw) => (isContainerId(Number(raw.trim())) ? String(Number(raw.trim())) : null)}
					onSave={(raw) => setModules({ chat: { phoneCt: Number(raw) } })}
				/>
			</Row>
			<Row label="Status" hint={status ? mirrorStateLabel(status.state, enabled, status.hasToken, chat.phoneUrl) : "…"}>
				<Button disabled={busy || !chat.phoneSsh} title={chat.phoneSsh ? `Over ssh ${chat.phoneSsh}, container ${chat.phoneCt}` : "Set an SSH host first, or use Show token"} onClick={setup}>
					{status?.hasToken ? "Set up again" : "Set up"}
				</Button>
				<Button onClick={showToken}>{manual ? "Hide token" : "Show token"}</Button>
			</Row>
			{manual ? (
				<div className="max-w-3xl space-y-2 py-2 font-mono text-[11px] text-muted">
					<p>
						Put this PC's token on the phone server, in <span className="text-text">{manual.file}</span> (readable by the service's user only). As root
						where the server runs, paste:
					</p>
					<pre className="select-all overflow-x-auto bg-surface p-2 text-[11px] text-text ring-1 ring-border">{manual.command}</pre>
					<div className="flex gap-2">
						<Button onClick={() => copy(manual.command, "Commands")}>Copy commands</Button>
						<Button onClick={() => copy(manual.token, "Token")}>Copy token only</Button>
					</div>
					<p>The server reads the file on each request: no restart. Then turn the mirror on above. Keep the token private: it lets a PC talk to your phone.</p>
				</div>
			) : null}
			<Note>
				Set up makes a new key for this PC and copies it to the phone server over SSH; Show token is the same by hand. The PC connects out over the
				network to the URL above, so nothing on this PC is opened to the network. The phone can only send messages, stop a chat and answer approvals: it
				cannot change a chat's permissions, model or folder. While a chat the phone can see is working, this PC does not go to sleep.
			</Note>
		</Section>
	);
}
