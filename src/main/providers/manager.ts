import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { MAX_PROVIDERS, PROVIDER_PRESETS, apiModelId, parseApiModel, parseModelList, parseProvider, type ApiModel, type ModelProvider } from "../../shared/model-providers.ts";
import { ChatBridge } from "./bridge.ts";

/**
 * The user's local and API model providers: kept in `providers.json`, their
 * keys in the encrypted store. It tests them and says how to start Codex on
 * one of their models.
 */

const TEST_MS = 10_000;
/** The key's variable in the Codex process (for a translated provider, the translator's token instead). Codex reads it; the commands a model runs never see it. */
export const KEY_ENV = "TEEZOS_MODEL_KEY";

export type KeyAccess = {
	readonly get: (id: string) => string | null;
	readonly set: (id: string, value: string) => void;
	readonly remove: (id: string) => void;
};

export type ProviderTest = { readonly ok: boolean; readonly text: string; readonly models: readonly ApiModel[] };
export type ProviderLaunch = { readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> };
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** What Codex calls a provider: its config keys take no dashes. */
const codexName = (id: string): string => `teez_${id.replace(/-/g, "_")}`;

export class ProviderManager {
	readonly #file: string;
	readonly #keys: KeyAccess;
	readonly #fetch: Fetch;
	readonly #bridge: ChatBridge;
	#list: ModelProvider[];

	constructor(file: string, keys: KeyAccess, fetcher: Fetch = (url, init) => fetch(url, init)) {
		this.#file = file;
		this.#keys = keys;
		this.#fetch = fetcher;
		this.#list = this.#load();
		this.#bridge = new ChatBridge((id) => {
			const provider = this.#list.find((p) => p.id === id);
			return provider ? { baseUrl: provider.baseUrl, key: this.#keys.get(id), signatures: new URL(provider.baseUrl).hostname.endsWith("googleapis.com") } : null;
		});
		this.#translate();
	}

	/** Starts the translator once a provider needs it. */
	#translate(): void {
		if (this.#list.some((p) => p.api === "chat")) void this.#bridge.start().catch(() => {});
	}

	close(): void {
		this.#bridge.close();
	}

	#load(): ModelProvider[] {
		if (!existsSync(this.#file)) return [];
		try {
			const raw: unknown = JSON.parse(readFileSync(this.#file, "utf8"));
			const out: ModelProvider[] = [];
			for (const item of Array.isArray(raw) ? raw : []) {
				const provider = parseProvider(item);
				if (provider && !out.some((p) => p.id === provider.id)) out.push(provider);
			}
			return out.slice(0, MAX_PROVIDERS);
		} catch {
			try {
				renameSync(this.#file, `${this.#file}.corrupt`);
			} catch {
				// Could not move it aside; starting empty is still right.
			}
			return [];
		}
	}

	#write(next: ModelProvider[]): void {
		const temp = `${this.#file}.tmp`;
		writeFileSync(temp, JSON.stringify(next, null, 2), "utf8");
		renameSync(temp, this.#file);
		this.#list = next;
		this.#translate();
	}

	list(): readonly ModelProvider[] {
		return this.#list;
	}

	hasKey(id: string): boolean {
		return Boolean(this.#keys.get(id));
	}

	/** Adds or replaces one. `key`: a new key, "" to clear it, undefined to keep the saved one. */
	save(raw: unknown, key?: string): ModelProvider | { readonly error: string } {
		const provider = parseProvider(raw);
		if (!provider) return { error: "Check the name and address. Use https, or http for this PC or your local network." };
		const before = this.#list.find((p) => p.id === provider.id);
		if (!before && this.#list.length >= MAX_PROVIDERS) return { error: `At most ${MAX_PROVIDERS} providers.` };
		// A saved key belongs to the server it was typed for: a new address needs it typed again.
		if (before && key === undefined && new URL(before.baseUrl).origin !== new URL(provider.baseUrl).origin) this.#keys.remove(provider.id);
		if (key?.trim()) this.#keys.set(provider.id, key.trim());
		else if (key !== undefined) this.#keys.remove(provider.id);
		this.#write(before ? this.#list.map((p) => (p.id === provider.id ? provider : p)) : [...this.#list, provider]);
		return provider;
	}

	remove(id: string): void {
		this.#write(this.#list.filter((p) => p.id !== id));
		this.#keys.remove(id);
	}

	#ask(provider: ModelProvider, path: string, body?: unknown): Promise<Response> {
		const key = this.#keys.get(provider.id);
		return this.#fetch(`${provider.baseUrl}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			// A redirect could carry the key to another server.
			redirect: "error",
			signal: AbortSignal.timeout(TEST_MS),
		});
	}

	/** Whether the server has this address. An empty request: one that has it complains about the fields, one without it about the address. */
	async #has(provider: ModelProvider, path: string): Promise<"yes" | "no" | "refused" | "silent"> {
		try {
			const answer = await this.#ask(provider, path, {});
			const said = await answer.text();
			if (answer.status === 401 || answer.status === 403) return "refused";
			const missing = answer.status === 405 || answer.status === 501 || (answer.status === 404 && !/model/i.test(said)) || /unexpected endpoint/i.test(said);
			return missing ? "no" : "yes";
		} catch {
			return "silent";
		}
	}

	/** Lists the server's models and checks which API it speaks, switching to the chat one when that is all it has. No model is run. */
	async test(id: string): Promise<ProviderTest> {
		const provider = this.#list.find((p) => p.id === id);
		const fail = (text: string, models: readonly ApiModel[] = []): ProviderTest => ({ ok: false, text, models });
		if (!provider) return fail("No such provider.");
		let models: ApiModel[];
		try {
			const answer = await this.#ask(provider, "/models");
			if (answer.status === 401 || answer.status === 403) return fail("The server refused the key.");
			// Gemini calls a wrong key a bad request.
			if (answer.status === 400 && /api.?key/i.test(await answer.clone().text())) return fail("The server refused the key.");
			if (!answer.ok) return fail(`The server answered ${answer.status}. Check the address (it usually ends in /v1).`);
			models = parseModelList(await answer.json());
		} catch (cause) {
			if (cause instanceof SyntaxError) return fail("That address did not answer with a model list. It usually ends in /v1.");
			return fail(`No answer from ${provider.baseUrl}. Is the server running?`);
		}
		if (models.length === 0) return fail("Connected, but the server lists no chat models. Download or load one first.");
		const count = `${models.length} ${models.length === 1 ? "model" : "models"}`;
		const connected = `Connected: ${count}. Tick the ones you want in the model menu.`;
		let has = provider.api === "chat" ? "no" : await this.#has(provider, "/responses");
		if (has === "yes") return { ok: true, text: connected, models };
		if (has === "no") {
			has = await this.#has(provider, "/chat/completions");
			if (has === "yes") {
				// The provider may have been edited or removed while the server was answering.
				const now = this.#list.find((p) => p.id === id);
				if (now && now.api !== "chat" && now.baseUrl === provider.baseUrl) this.#write(this.#list.map((p) => (p.id === id ? { ...p, api: "chat" } : p)));
				// So a chat can start right away.
				await this.#bridge.start().catch(() => {});
				return { ok: true, text: connected, models };
			}
		}
		if (has === "refused") return fail("The server lists its models but refused the key.", models);
		return fail(`Connected (${count}), but ${has === "no" ? "this server has no chat API TeezOS can use" : "its chat API did not answer"}.`, models);
	}

	/** The model of a chat Codex has on record, as TeezOS names it. A removed provider's keeps a name that says so when used. */
	modelOf(codexProvider: string, model: string): string {
		if (!codexProvider.startsWith("teez_")) return model;
		const id = this.#list.find((p) => codexName(p.id) === codexProvider)?.id ?? codexProvider.slice("teez_".length).replace(/_/g, "-");
		return apiModelId(id, model);
	}

	/** How to start Codex on `modelId`; null for a model that is not a provider's. */
	launch(modelId: string): ProviderLaunch | { readonly error: string } | null {
		if (!modelId.startsWith("api:")) return null;
		const ref = parseApiModel(modelId);
		const provider = this.#list.find((p) => p.id === ref?.provider);
		if (!ref || !provider) return { error: "That model's provider is no longer in Settings → Local & API models." };
		const key = this.#keys.get(provider.id);
		if (!key && PROVIDER_PRESETS.find((p) => p.id === provider.preset)?.key === "required") return { error: `${provider.name} needs a key: Settings → Local & API models.` };
		const chat = provider.api === "chat";
		const address = chat ? this.#bridge.urlFor(provider.id) : provider.baseUrl;
		if (!address) {
			this.#translate();
			return { error: "TeezOS is still starting its connection to that model. Send it again in a moment." };
		}
		const secret = chat ? this.#bridge.token : key;
		const name = codexName(provider.id);
		const context = provider.models.find((m) => m.id === ref.model)?.context ?? provider.contextTokens;
		const settings = [
			`model_provider=${name}`,
			`model_providers.${name}.name=${name}`,
			`model_providers.${name}.base_url=${address}`,
			`model_providers.${name}.wire_api=responses`,
			// A slow PC can take minutes to read a long chat before its first word.
			`model_providers.${name}.stream_idle_timeout_ms=900000`,
			...(secret ? [`model_providers.${name}.env_key=${KEY_ENV}`, `shell_environment_policy.exclude=['${KEY_ENV}']`] : []),
			`model_context_window=${context}`,
			"web_search=disabled",
			"model_reasoning_summary=none",
			// Codex's own sub-agents and goals: 13 KB of every request, in a tool format other servers may refuse.
			"features.multi_agent=false",
			"features.goals=false",
		];
		return { args: settings.flatMap((s) => ["-c", s]), env: secret ? { [KEY_ENV]: secret } : {} };
	}
}
