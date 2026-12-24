import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { ProvidersState, ProviderView } from "../../../main/ipc/providers.ts";
import type { ProviderTest } from "../../../main/providers/manager.ts";
import { DEFAULT_CONTEXT, MAX_PINNED, isLocalProvider, type ApiModel, type ModelProvider, type ProviderPreset } from "../../../shared/model-providers.ts";
import { useAgents } from "../../state/agents.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Note, Row, Section, Toggle } from "./controls.tsx";

/**
 * Local and API models: add a server, test it, tick the models that belong in
 * the model menu. A key is typed here, saved encrypted by the main process,
 * and never shown again.
 */

const input = "w-full border border-border bg-surface px-2 py-1 font-mono text-[11.5px] text-text outline-none focus:border-red/50";
/** A long list (OpenRouter has hundreds) is searched, not scrolled. */
const SHOWN = 60;

export function ModelsPage(): React.JSX.Element {
	const [state, setState] = useState<ProvidersState | null>(null);
	const [custom, setCustom] = useState(false);
	const codexReason = useAgents((s) => s.codexReason);

	const apply = (next: ProvidersState): void => {
		setState(next);
		useAgents.getState().setProviders(next.providers);
	};
	useEffect(() => {
		void window.teez.agents.providers().then(setState);
	}, []);

	if (!state) return <Section title="Your providers">{null}</Section>;
	const used = new Set(state.providers.map((p) => p.id));

	const add = async (preset: ProviderPreset): Promise<void> => {
		const { id, name, baseUrl, api, contextTokens } = preset;
		const r = await window.teez.agents.saveProvider({ id, name, preset: id, baseUrl, api, contextTokens, models: [] });
		apply(r.state);
		if (!r.ok) useUi.getState().toast(r.error ?? "Could not add it.", "error");
	};

	const offer = (local: boolean): React.JSX.Element[] =>
		state.presets
			.filter((p) => !used.has(p.id) && isLocalProvider(p) === local)
			.map((preset) => (
				<Row key={preset.id} label={preset.name} hint={preset.blurb}>
					<Button onClick={() => void add(preset)}>Add</Button>
				</Row>
			));

	return (
		<>
			<Section title="Your providers">
				<Note>
					Models on your own PC or behind your own API key, in the same model menu as the others. They work through Codex, so they can read and edit files, run commands and ask for approval, if the model is good at using tools. No ChatGPT login is needed, but Codex has to be installed.
				</Note>
				{codexReason === "codex-not-found" || codexReason === "codex-unsupported" ? (
					<p className="font-mono text-[11px] text-red-hot">{codexReason === "codex-not-found" ? "Codex is not installed" : "This Codex version is not supported"}: set it up in Settings → Chat first.</p>
				) : null}
				{state.providers.length === 0 ? <p className="font-mono text-[11px] text-muted">None yet. Add one below.</p> : null}
				{state.providers.map((p) => (
					<ProviderCard key={p.id} provider={p} preset={state.presets.find((x) => x.id === p.preset)} onState={apply} />
				))}
			</Section>
			<Section title="Add: on your PC">{offer(true)}</Section>
			<Section title="Add: cloud, with your own key">{offer(false)}</Section>
			<Section title="Add: anything else">
				<Row label="Another server" hint="Any server that works with OpenAI's API, for example Ollama on another PC in your network.">
					<Button onClick={() => setCustom(true)}>Add custom…</Button>
				</Row>
				{custom ? (
					<CustomForm
						taken={used}
						onDone={(next) => {
							if (next) apply(next);
							setCustom(false);
						}}
					/>
				) : null}
			</Section>
		</>
	);
}

function ProviderCard({ provider, preset, onState }: { readonly provider: ProviderView; readonly preset: ProviderPreset | undefined; readonly onState: (s: ProvidersState) => void }): React.JSX.Element {
	const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
	const [context, setContext] = useState(String(provider.contextTokens));
	const [key, setKey] = useState("");
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<ProviderTest | null>(null);
	const [search, setSearch] = useState("");
	const changed = baseUrl.trim() !== provider.baseUrl || context.trim() !== String(provider.contextTokens) || key.trim() !== "";
	const needsKey = preset?.key === "required" && !provider.keySet && !key.trim();

	const save = async (change: Partial<Pick<ModelProvider, "models" | "api">> = {}): Promise<boolean> => {
		const { id, name, preset: from, api, models } = provider;
		const r = await window.teez.agents.saveProvider({ id, name, preset: from, baseUrl, api, contextTokens: Number(context), models, ...change }, key.trim() || undefined);
		onState(r.state);
		if (!r.ok) {
			useUi.getState().toast(r.error ?? "Could not save.", "error");
			return false;
		}
		const saved = r.state.providers.find((p) => p.id === id);
		if (saved) {
			setBaseUrl(saved.baseUrl);
			setContext(String(saved.contextTokens));
		}
		setKey("");
		return true;
	};

	const test = async (): Promise<void> => {
		setBusy(true);
		setResult(null);
		try {
			if (changed && !(await save())) return;
			const tested = await window.teez.agents.testProvider(provider.id);
			// First: the test may have turned compatibility mode on, and ticking a model saves the whole provider.
			onState(await window.teez.agents.providers());
			setResult(tested);
		} finally {
			setBusy(false);
		}
	};

	const pinned = new Set(provider.models.map((m) => m.id));
	// What the last test found, with ticked models the server no longer lists kept so they can be unticked.
	const all = result && result.models.length > 0 ? [...provider.models.filter((m) => !result.models.some((x) => x.id === m.id)), ...result.models] : provider.models;
	const words = search.trim().toLowerCase();
	const found = words ? all.filter((m) => `${m.label} ${m.id}`.toLowerCase().includes(words)) : all;

	return (
		<div className="cut-corner space-y-2 border border-border bg-surface/40 p-3">
			<div className="flex items-baseline gap-2">
				<span className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">{provider.name}</span>
				<span className="font-mono text-[10.5px] text-muted">{isLocalProvider(provider) ? "local · no plan limit" : "API · billed by the provider"}</span>
			</div>
			<label className="block space-y-1">
				<span className="font-mono text-[11px] text-text/90">Address</span>
				<input spellCheck={false} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={input} />
			</label>
			<label className="block space-y-1">
				<span className="font-mono text-[11px] text-text/90">Context size in tokens (match what the server is set to; 32768 or more works best)</span>
				<input inputMode="numeric" value={context} onChange={(e) => setContext(e.target.value.replace(/\D/g, ""))} className={input} />
			</label>
			{preset?.key === "none" ? null : (
				<label className="block space-y-1">
					<span className="font-mono text-[11px] text-text/90">
						API key{preset?.key === "required" ? "" : " (if it needs one)"} · {provider.keySet ? <span className="text-[#73c991]">saved</span> : <span className="text-muted">not set</span>}
					</span>
					<input type="password" autoComplete="off" spellCheck={false} placeholder={provider.keySet ? "•••••• (type to replace)" : ""} value={key} onChange={(e) => setKey(e.target.value)} className={input} />
				</label>
			)}
			<Row label="Compatibility mode" hint="Uses the older chat API. The test turns it on when a server needs it; try it yourself if a model answers but its tools do not work.">
				<Toggle value={provider.api === "chat"} label={`Compatibility mode for ${provider.name}`} onChange={(on) => void save({ api: on ? "chat" : "responses" })} />
			</Row>
			<div className="flex flex-wrap items-center gap-2">
				{changed ? (
					<Button tone="hot" onClick={() => void save()}>
						Save
					</Button>
				) : null}
				<Button disabled={busy || needsKey} onClick={() => void test()}>
					{busy ? "Testing…" : "Test and list models"}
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
						if (window.confirm(`Remove ${provider.name}${provider.keySet ? " and its saved key" : ""}?`)) void window.teez.agents.removeProvider(provider.id).then(onState);
					}}
				>
					Remove
				</Button>
			</div>
			{result ? <p className={`font-mono text-[11px] ${result.ok ? "text-[#73c991]" : "text-red-hot"}`}>{result.text}</p> : null}
			{all.length > 0 ? (
				<div className="space-y-1">
					<p className="font-mono text-[11px] text-text/90">In the model menu · {provider.models.length}</p>
					{all.length > 12 ? <input placeholder="Search models…" value={search} onChange={(e) => setSearch(e.target.value)} className={input} /> : null}
					<div className="max-h-64 overflow-y-auto">
						{found.slice(0, SHOWN).map((m) => (
							<label key={m.id} title={m.id} className="flex items-center gap-2 py-0.5 font-mono text-[11px] text-muted hover:text-text">
								<input
									type="checkbox"
									checked={pinned.has(m.id)}
									disabled={!pinned.has(m.id) && pinned.size >= MAX_PINNED}
									onChange={(e) => void save({ models: e.target.checked ? [...provider.models, m] : provider.models.filter((x) => x.id !== m.id) })}
								/>
								<span className="min-w-0 flex-1 truncate">{m.label}</span>
								{m.context ? <span className="tabular-nums">{Math.round(m.context / 1000)}k</span> : null}
							</label>
						))}
						{found.length > SHOWN ? <p className="font-mono text-[10.5px] text-muted">{found.length - SHOWN} more: search to narrow it down.</p> : null}
					</div>
				</div>
			) : null}
		</div>
	);
}

function CustomForm({ onDone, taken }: { readonly onDone: (state: ProvidersState | null) => void; readonly taken: ReadonlySet<string> }): React.JSX.Element {
	const [name, setName] = useState("");
	const [baseUrl, setBaseUrl] = useState("");
	const [error, setError] = useState<string | null>(null);
	const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 32).replace(/-+$/, "");

	const add = async (): Promise<void> => {
		if (!id || taken.has(id)) return setError(id ? `"${id}" is already used.` : "Give it a name that starts with a letter.");
		const r = await window.teez.agents.saveProvider({ id, name: name.trim(), preset: "custom", baseUrl, contextTokens: DEFAULT_CONTEXT, models: [] });
		if (!r.ok) return setError(r.error ?? "Could not add it.");
		onDone(r.state);
	};

	return (
		<div className="cut-corner space-y-2 border border-border p-3">
			<input className={input} placeholder="Name, e.g. Gaming PC" value={name} onChange={(e) => setName(e.target.value)} />
			<input className={input} spellCheck={false} placeholder="Address, e.g. http://192.168.1.20:11434/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
			<p className="font-mono text-[10.5px] text-muted">What you write and the files the model reads go to this server: only add one you trust.</p>
			{error ? <p className="font-mono text-[11px] text-red-hot">{error}</p> : null}
			<div className="flex gap-2">
				<Button tone="hot" onClick={() => void add()}>
					Add
				</Button>
				<Button onClick={() => onDone(null)}>Cancel</Button>
			</div>
		</div>
	);
}
