import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ConnectionsState, ConnectionView, RegistryResult } from "../../../main/ipc/connections.ts";
import { connectionFromPreset, type Preset } from "../../../shared/connections.ts";
import { CATEGORIES } from "../../../shared/catalog.ts";
import { registryId, type RegistryEntry } from "../../../shared/registry.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Note, Row, Section, Toggle } from "./controls.tsx";
import { ServiceIcon } from "./ServiceIcon.tsx";

/**
 * Outside services every AI in TeezOS can use with `teezos NAME TOOL`. Keys
 * are typed here, saved encrypted by the main process, and never shown again:
 * a saved key reads as "saved", and a new value replaces it.
 */

const input = "w-full border border-border bg-surface px-2 py-1 font-mono text-[11.5px] text-text outline-none focus:border-red/50";

export function ConnectionsPage(): React.JSX.Element {
	const [state, setState] = useState<ConnectionsState | null>(null);
	const [adding, setAdding] = useState<"custom" | null>(null);
	const [tab, setTab] = useState<"browse" | "registry">("browse");

	useEffect(() => {
		void window.teez.agents.connections().then(setState);
	}, []);

	if (!state) return <Section title="Connections">{null}</Section>;
	const used = new Set(state.connections.map((c) => c.id));

	return (
		<>
			<Section title="Connections">
				<Note>
					Services every AI here can use, Claude, Codex and Antigravity alike: they run <span className="text-text">teezos NAME TOOL</span> and only read a service's tools when they need them, so nothing is added to every message. Keys and sign-ins stay encrypted in TeezOS; AIs never see them. Chats opened after a change see it.
				</Note>
				{state.connections.length === 0 ? <p className="font-mono text-[11px] text-muted">None yet. Add one below.</p> : null}
				{state.connections.map((c) => (
					<ConnectionCard key={c.id} connection={c} preset={state.presets.find((p) => p.id === c.preset)} onState={setState} />
				))}
			</Section>
			<Section title="Add">
				<div className="flex gap-1.5">
					<Chip on={tab === "browse"} onClick={() => setTab("browse")}>Browse</Chip>
					<Chip on={tab === "registry"} onClick={() => setTab("registry")}>Registry</Chip>
				</div>
				{tab === "browse" ? <Browse presets={state.presets} used={used} onState={setState} /> : <Registry used={used} onState={setState} />}
				<Row label="Your own MCP server" hint="Any MCP server: a program TeezOS starts (stdio) or an https address.">
					<Button onClick={() => setAdding("custom")}>Add custom…</Button>
				</Row>
				{adding ? <CustomForm onDone={(next) => { if (next) setState(next); setAdding(null); }} taken={used} /> : null}
			</Section>
		</>
	);
}

function Chip({ on, onClick, children }: { readonly on: boolean; readonly onClick: () => void; readonly children: React.ReactNode }): React.JSX.Element {
	return (
		<button type="button" aria-pressed={on} onClick={onClick} className={`border px-2 py-0.5 font-condensed text-xs uppercase tracking-wider ${on ? "border-red bg-red/20 text-text" : "border-border text-muted hover:text-text"}`}>
			{children}
		</button>
	);
}

const HOW: Readonly<Record<Preset["auth"], string>> = { oauth: "Sign in", key: "API key", none: "No key" };

function Tile({ icon, title, badge, text, detail, added, onAdd }: { readonly icon: string; readonly title: string; readonly badge: string; readonly text: string; readonly detail?: string; readonly added: boolean; readonly onAdd: () => void }): React.JSX.Element {
	return (
		<div className="flex flex-col gap-1 border border-border bg-surface/40 p-2.5">
			<span className="flex items-center gap-2 font-condensed text-sm font-semibold uppercase tracking-wider text-text">
				<ServiceIcon id={icon} name={title} />
				{title}
			</span>
			{detail ? <span className="break-all font-mono text-[10px] text-muted">{detail}</span> : null}
			<span className="flex-1 font-mono text-[10.5px] text-muted">{text}</span>
			<div className="flex items-center justify-between gap-2">
				<span className="font-mono text-[10px] uppercase text-muted">{badge}</span>
				{added ? <span className="font-mono text-[10.5px] text-muted">Added</span> : <Button onClick={onAdd}>Add</Button>}
			</div>
		</div>
	);
}

function save(connection: unknown, onState: (s: ConnectionsState) => void): void {
	void window.teez.agents.saveConnection(connection, {}).then((r) => {
		onState(r.state);
		if (!r.ok) useUi.getState().toast(r.error ?? "Could not add it.", "error");
		else useUi.getState().toast("Added. Finish setting it up at the top of this page.", "info");
	});
}

const grid = "grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2";

function Browse({ presets, used, onState }: { readonly presets: readonly Preset[]; readonly used: ReadonlySet<string>; readonly onState: (s: ConnectionsState) => void }): React.JSX.Element {
	const [query, setQuery] = useState("");
	const [category, setCategory] = useState<string | null>(null);
	const words = query.trim().toLowerCase();
	const shown = presets.filter((p) => (!category || p.category === category) && (!words || `${p.name} ${p.blurb} ${p.category}`.toLowerCase().includes(words)));
	return (
		<div className="space-y-2">
			<input className={input} aria-label="Search services" placeholder="Search services…" value={query} onChange={(e) => setQuery(e.target.value)} />
			<div className="flex flex-wrap gap-1.5">
				<Chip on={category === null} onClick={() => setCategory(null)}>All</Chip>
				{CATEGORIES.map((c) => (
					<Chip key={c} on={category === c} onClick={() => setCategory(c)}>{c}</Chip>
				))}
			</div>
			<div className={grid}>
				{shown.map((p) => (
					<Tile
						key={p.id}
						icon={p.id}
						title={p.name}
						badge={p.requires ? "Needs a program" : HOW[p.auth]}
						text={p.blurb}
						added={used.has(p.id)}
						// Off until it has its key or its sign-in.
						onAdd={() => save({ ...connectionFromPreset(p), enabled: p.auth === "none" && !p.requires }, onState)}
					/>
				))}
			</div>
			{shown.length === 0 ? <p className="font-mono text-[11px] text-muted">Nothing here. Try the Registry tab.</p> : null}
		</div>
	);
}

function Registry({ used, onState }: { readonly used: ReadonlySet<string>; readonly onState: (s: ConnectionsState) => void }): React.JSX.Element {
	const [query, setQuery] = useState("");
	const [result, setResult] = useState<RegistryResult | null>(null);
	const [busy, setBusy] = useState(false);

	const search = async (): Promise<void> => {
		setBusy(true);
		try {
			setResult(await window.teez.agents.searchRegistry(query));
		} finally {
			setBusy(false);
		}
	};

	const add = (entry: RegistryEntry): void => {
		const what = entry.transport === "http" ? entry.url : [entry.command, ...(entry.args ?? [])].join(" ");
		const warning = entry.transport === "http" ? "Your AIs will send requests to this address." : "This program will run on your PC with your rights.";
		if (!window.confirm(`Add ${entry.name}?\n\n${what}\n\n${warning} Nobody has checked it. Only add it if you trust the publisher.`)) return;
		const { name, title, description: _description, ...how } = entry;
		save({ ...how, id: registryId(name, used), name: title, preset: "registry", enabled: false }, onState);
	};

	return (
		<div className="space-y-2">
			<Note>The official MCP registry. Anyone can publish there and nothing is checked. Your search words are sent to it.</Note>
			<div className="flex gap-2">
				<input className={input} aria-label="Search the registry" placeholder="Search the registry…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void search(); }} />
				<Button disabled={busy || !query.trim()} onClick={() => void search()}>{busy ? "Searching…" : "Search"}</Button>
			</div>
			{result?.error ? <p className="font-mono text-[11px] text-red-hot">{result.error}</p> : null}
			{result?.ok && result.entries.length === 0 ? <p className="font-mono text-[11px] text-muted">No matches.</p> : null}
			<div className={grid}>
				{result?.entries.map((entry) => (
					<Tile key={entry.name} icon="" title={entry.title} detail={`${entry.name} · ${entry.url ?? entry.args?.join(" ") ?? ""}`} badge="Unchecked" text={entry.description} added={false} onAdd={() => add(entry)} />
				))}
			</div>
		</div>
	);
}

function ConnectionCard({ connection, preset, onState }: { readonly connection: ConnectionView; readonly preset: Preset | undefined; readonly onState: (s: ConnectionsState) => void }): React.JSX.Element {
	const [values, setValues] = useState<Record<string, string>>({});
	const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);
	const [busy, setBusy] = useState(false);
	const toast = useUi((s) => s.toast);
	const fields = connection.secretKeys.map((key) => preset?.secrets.find((s) => s.key === key) ?? { key, label: key, hint: "" });
	const canSignIn = connection.transport === "http" && (preset ? preset.auth === "oauth" : !connection.bearerKey);
	const missing = fields.some((f) => !("optional" in f && f.optional) && !connection.keysSet.includes(f.key));

	const save = async (patch: Partial<ConnectionView> = {}): Promise<boolean> => {
		const { keysSet: _ignored, signedIn: _signedIn, installed: _installed, canInstall: _canInstall, ...plain } = { ...connection, ...patch };
		const r = await window.teez.agents.saveConnection(plain, values);
		onState(r.state);
		if (!r.ok) toast(r.error ?? "Could not save.", "error");
		else setValues({});
		return r.ok;
	};

	const test = async (): Promise<void> => {
		setBusy(true);
		setResult(null);
		try {
			if (Object.keys(values).length > 0 && !(await save())) return;
			setResult(await window.teez.agents.testConnection(connection.id));
		} finally {
			setBusy(false);
		}
	};

	const needsInstall = Boolean(preset?.requires) && !connection.installed;
	const install = async (): Promise<void> => {
		if (!window.confirm(`Download ${connection.name} from its GitHub releases and install it for TeezOS?`)) return;
		setBusy(true);
		setResult({ text: "Downloading…", failed: false });
		try {
			const r = await window.teez.agents.installConnection(connection.id);
			onState(r.state);
			setResult(r);
		} finally {
			setBusy(false);
		}
	};

	const signIn = async (): Promise<void> => {
		setBusy(true);
		setResult({ text: "Finish signing in in your browser…", failed: false });
		try {
			const r = await window.teez.agents.signInConnection(connection.id);
			onState(r.state);
			setResult(r);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="cut-corner space-y-2 border border-border bg-surface/40 p-3">
			<div className="flex items-center gap-2">
				<ServiceIcon id={connection.preset} name={connection.name} />
				<span className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">{connection.name}</span>
				<span className="font-mono text-[10.5px] text-muted">teezos {connection.id}</span>
				<div className="flex-1" />
				<Toggle value={connection.enabled} label={`${connection.name} on`} onChange={(enabled) => void save({ enabled })} />
			</div>
			<p className="truncate font-mono text-[10.5px] text-muted">{connection.transport === "http" ? connection.url : [connection.command, ...(connection.args ?? [])].join(" ")}</p>
			{fields.map((f) => (
				<label key={f.key} className="block space-y-1">
					<span className="font-mono text-[11px] text-text/90">
						{f.label}
						{"optional" in f && f.optional ? " (optional)" : ""} · {connection.keysSet.includes(f.key) ? <span className="text-[#73c991]">saved</span> : <span className="text-muted">not set</span>}
					</span>
					<input
						type="password"
						autoComplete="off"
						spellCheck={false}
						placeholder={connection.keysSet.includes(f.key) ? "•••••• (type to replace)" : f.hint || f.key}
						value={values[f.key] ?? ""}
						onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
						className={input}
					/>
				</label>
			))}
			<div className="flex flex-wrap items-center gap-2">
				{Object.keys(values).length > 0 ? <Button tone="hot" onClick={() => void save()}>Save key</Button> : null}
				{needsInstall && connection.canInstall ? <Button tone="hot" disabled={busy} onClick={() => void install()}>Install</Button> : null}
				{needsInstall ? <span className="font-mono text-[10.5px] text-muted">Not installed{connection.canInstall ? "" : `. ${preset?.requires}`}</span> : null}
				{canSignIn ? <Button tone={connection.signedIn ? "plain" : "hot"} disabled={busy} onClick={() => void signIn()}>{connection.signedIn ? "Sign in again" : "Sign in"}</Button> : null}
				<Button disabled={busy || needsInstall || (missing && Object.keys(values).length === 0)} onClick={() => void test()}>
					{busy ? "Testing…" : "Test"}
				</Button>
				{preset?.keyUrl ? (
					<button type="button" onClick={() => void window.teez.agents.openExternal(preset.keyUrl as string)} className="flex items-center gap-1 font-mono text-[10.5px] text-muted hover:text-text">
						<ExternalLink size={11} /> get a key
					</button>
				) : null}
				<div className="flex-1" />
				<Button
					tone="danger"
					onClick={() => {
						if (window.confirm(`Remove ${connection.name} and its saved key?`)) void window.teez.agents.removeConnection(connection.id).then(onState);
					}}
				>
					Remove
				</Button>
			</div>
			{missing && !connection.enabled ? <p className="font-mono text-[10.5px] text-muted">Add its key, then turn it on.</p> : null}
			{result ? <p className={`font-mono text-[11px] ${result.failed ? "text-red-hot" : "text-[#73c991]"}`}>{result.text}</p> : null}
		</div>
	);
}

function CustomForm({ onDone, taken }: { readonly onDone: (state: ConnectionsState | null) => void; readonly taken: ReadonlySet<string> }): React.JSX.Element {
	const [name, setName] = useState("");
	const [transport, setTransport] = useState<"stdio" | "http">("stdio");
	const [target, setTarget] = useState("");
	const [secretKey, setSecretKey] = useState("");
	const [error, setError] = useState<string | null>(null);
	const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 32);

	const add = async (): Promise<void> => {
		if (!id || taken.has(id)) return setError(id ? `"${id}" is already used.` : "Give it a name.");
		const key = secretKey.trim().toUpperCase();
		const parts = target.trim().match(/(?:[^\s"]+|"[^"]*")+/g)?.map((p) => p.replace(/^"|"$/g, "")) ?? [];
		const connection =
			transport === "stdio"
				? { id, name: name.trim(), preset: "custom", transport, command: parts[0] ?? "", args: parts.slice(1), secretKeys: key ? [key] : [], enabled: false }
				: { id, name: name.trim(), preset: "custom", transport, url: target.trim(), secretKeys: key ? [key] : [], ...(key ? { bearerKey: key } : {}), enabled: false };
		const r = await window.teez.agents.saveConnection(connection, {});
		if (!r.ok) return setError(r.error ?? "Could not add it.");
		onDone(r.state);
	};

	return (
		<div className="cut-corner space-y-2 border border-border p-3">
			<input className={input} placeholder="Name (becomes the command: teezos my-server)" value={name} onChange={(e) => setName(e.target.value)} />
			<div className="flex gap-3 font-mono text-[11px]">
				{(["stdio", "http"] as const).map((t) => (
					<label key={t} className="flex items-center gap-1">
						<input type="radio" checked={transport === t} onChange={() => setTransport(t)} /> {t === "stdio" ? "Program (stdio)" : "Address (https)"}
					</label>
				))}
			</div>
			<input
				className={input}
				placeholder={transport === "stdio" ? 'Command, e.g. npx -y @scope/some-mcp-server --flag' : "https://example.com/mcp"}
				value={target}
				onChange={(e) => setTarget(e.target.value)}
			/>
			<input
				className={input}
				placeholder={transport === "stdio" ? "Key's environment variable, if it needs one (e.g. API_KEY)" : "Key name, sent as Authorization: Bearer (optional)"}
				value={secretKey}
				onChange={(e) => setSecretKey(e.target.value)}
			/>
			<p className="font-mono text-[10.5px] text-muted">A program runs on this PC with your rights: only add servers you trust. You set the key and turn it on in its card.</p>
			{error ? <p className="font-mono text-[11px] text-red-hot">{error}</p> : null}
			<div className="flex gap-2">
				<Button tone="hot" onClick={() => void add()}>Add</Button>
				<Button onClick={() => onDone(null)}>Cancel</Button>
			</div>
		</div>
	);
}
