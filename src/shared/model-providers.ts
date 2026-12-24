/**
 * Local and API model providers: Ollama, LM Studio, OpenRouter or any server
 * that speaks one of OpenAI's two APIs. Their chats run through Codex (its tools
 * and approvals), pointed at the provider instead of a ChatGPT plan. A model is
 * named `api:<provider>:<model>` everywhere TeezOS stores one, on the codex
 * agent. Shared by the main process and the settings page.
 */

export type ApiModel = { readonly id: string; readonly label: string; readonly context?: number };

/** What a server speaks: the Responses API Codex uses, or only the older chat one, which TeezOS translates (main/providers/bridge.ts). */
export type ProviderApi = "responses" | "chat";

export type ModelProvider = {
	/** Lowercase letters, digits and dashes; part of every model id. */
	readonly id: string;
	readonly name: string;
	/** The preset it came from, or "custom". */
	readonly preset: string;
	/** The API's root, e.g. http://localhost:11434/v1 (no trailing slash). */
	readonly baseUrl: string;
	readonly api: ProviderApi;
	/** What the server can hold, unless a model says otherwise. Codex shortens the chat to fit. */
	readonly contextTokens: number;
	/** The models shown in the model menu. */
	readonly models: readonly ApiModel[];
};

export type ProviderPreset = {
	readonly id: string;
	readonly name: string;
	readonly blurb: string;
	readonly baseUrl: string;
	readonly api: ProviderApi;
	readonly key: "none" | "optional" | "required";
	readonly contextTokens: number;
	readonly keyUrl?: string;
};

export const DEFAULT_CONTEXT = 32_768;
export const MAX_PROVIDERS = 20;
export const MAX_PINNED = 40;

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
	{
		id: "ollama",
		name: "Ollama",
		blurb: "Models on this PC. Free. Give Ollama a context of at least 32k (its app's settings, or OLLAMA_CONTEXT_LENGTH): the default is too small for an agent.",
		baseUrl: "http://localhost:11434/v1",
		api: "responses",
		key: "none",
		contextTokens: DEFAULT_CONTEXT,
	},
	{
		id: "lmstudio",
		name: "LM Studio",
		blurb: "Models on this PC. Free. Start its server (Developer tab) and load the model with a context of at least 32k.",
		baseUrl: "http://localhost:1234/v1",
		api: "responses",
		key: "none",
		contextTokens: DEFAULT_CONTEXT,
	},
	{
		id: "llamacpp",
		name: "llama.cpp",
		blurb: "Models on this PC. Free. Start llama-server with --jinja (needed for tools) and -c 32768 or more.",
		baseUrl: "http://localhost:8080/v1",
		api: "chat",
		key: "optional",
		contextTokens: DEFAULT_CONTEXT,
	},
	{
		id: "vllm",
		name: "vLLM",
		blurb: "Models on this PC or a server in your network. Free. Start it with --enable-auto-tool-choice and the tool parser for your model.",
		baseUrl: "http://localhost:8000/v1",
		api: "chat",
		key: "optional",
		contextTokens: DEFAULT_CONTEXT,
	},
	{
		id: "jan",
		name: "Jan",
		blurb: "Models on this PC. Free. Turn on its local API server, and copy the key you set there if it has one.",
		baseUrl: "http://localhost:1337/v1",
		api: "chat",
		key: "optional",
		contextTokens: DEFAULT_CONTEXT,
	},
	{
		id: "openrouter",
		name: "OpenRouter",
		blurb: "Hundreds of cloud models with one key, billed by OpenRouter per use.",
		baseUrl: "https://openrouter.ai/api/v1",
		api: "responses",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://openrouter.ai/settings/keys",
	},
	{
		id: "gemini",
		name: "Google Gemini API",
		blurb: "Gemini with your own API key, separate from the Antigravity plan. Google sets the limits and any cost.",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		api: "chat",
		key: "required",
		contextTokens: 200_000,
		keyUrl: "https://aistudio.google.com/apikey",
	},
	{
		id: "groq",
		name: "Groq",
		blurb: "Open models, answered very fast. An agent sends a lot per message, so a free key can hit its per-minute limit.",
		baseUrl: "https://api.groq.com/openai/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://console.groq.com/keys",
	},
	{
		id: "openai",
		name: "OpenAI API",
		blurb: "OpenAI's models billed per use, separate from the ChatGPT plan.",
		baseUrl: "https://api.openai.com/v1",
		api: "responses",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://platform.openai.com/api-keys",
	},
	{
		id: "deepseek",
		name: "DeepSeek",
		blurb: "DeepSeek's own models, billed per use.",
		baseUrl: "https://api.deepseek.com/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://platform.deepseek.com/api_keys",
	},
	{
		id: "mistral",
		name: "Mistral",
		blurb: "Mistral's own models, billed per use.",
		baseUrl: "https://api.mistral.ai/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://console.mistral.ai/api-keys",
	},
	{
		id: "xai",
		name: "xAI",
		blurb: "Grok models, billed per use.",
		baseUrl: "https://api.x.ai/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://console.x.ai",
	},
	{
		id: "together",
		name: "Together AI",
		blurb: "Many open models, billed per use.",
		baseUrl: "https://api.together.xyz/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://api.together.ai/settings/api-keys",
	},
	{
		id: "fireworks",
		name: "Fireworks AI",
		blurb: "Many open models, billed per use.",
		baseUrl: "https://api.fireworks.ai/inference/v1",
		api: "chat",
		key: "required",
		contextTokens: 128_000,
		keyUrl: "https://app.fireworks.ai/settings/users/api-keys",
	},
];

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const MODEL_NAME = /^[\w@][\w.:/@+-]{0,159}$/;
const PLAIN_MODEL = /^(?:[A-Za-z0-9][\w.:-]{0,79})?$/;

const isText = (v: unknown): v is string => typeof v === "string";

export function apiModelId(provider: string, model: string): string {
	return `api:${provider}:${model}`;
}

/** `api:ollama:qwen3:8b` → its provider and the name the server knows; null for any other model. */
export function parseApiModel(id: string): { readonly provider: string; readonly model: string } | null {
	const match = /^api:([^:]+):(.+)$/.exec(id);
	const [, provider = "", model = ""] = match ?? [];
	return ID.test(provider) && MODEL_NAME.test(model) ? { provider, model } : null;
}

/** A model id as TeezOS accepts one: a plan's model, "" for the default, or a provider's. */
export function isModelId(id: string): boolean {
	return id.startsWith("api:") ? parseApiModel(id) !== null : PLAIN_MODEL.test(id);
}

/** Two models one running chat can move between: the same provider, or both on the plan. */
export function sameProvider(a: string, b: string): boolean {
	return (parseApiModel(a)?.provider ?? "") === (parseApiModel(b)?.provider ?? "");
}

/** This machine or the local network, where plain http is normal. */
function isLocalHost(host: string): boolean {
	if (host === "localhost" || host === "[::1]") return true;
	if (/^[a-z0-9-]+$/i.test(host) || /\.(local|lan|home|internal|ts\.net)$/i.test(host)) return true;
	const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
	if (!ip) return false;
	const [a, b] = [Number(ip[1]), Number(ip[2])];
	return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

/** On this PC or the user's own network: nothing to pay per use. */
export function isLocalProvider(provider: Pick<ModelProvider, "baseUrl">): boolean {
	return isLocalHost(new URL(provider.baseUrl).hostname);
}

/** The address as it is used, or null: https anywhere, plain http only on this PC or the local network. */
export function cleanBaseUrl(raw: string): string | null {
	const text = raw.trim();
	if (!text || text.length > 300) return null;
	try {
		const url = new URL(text);
		if (url.username || url.password || url.search || url.hash) return null;
		if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) return null;
		const clean = `${url.origin}${url.pathname}`.replace(/\/+$/, "").replace(/\/(responses|chat\/completions|models)$/, "");
		return /^[\w.:/[\]-]+$/.test(clean) ? clean : null;
	} catch {
		return null;
	}
}

function contextOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 2048 && value <= 10_000_000 ? Math.floor(value) : undefined;
}

function parseModel(raw: unknown): ApiModel | null {
	if (typeof raw !== "object" || raw === null) return null;
	const r = raw as Record<string, unknown>;
	if (!isText(r["id"]) || !MODEL_NAME.test(r["id"])) return null;
	const label = isText(r["label"]) && r["label"].trim() ? r["label"].trim().slice(0, 100) : r["id"];
	const context = contextOf(r["context"]);
	return { id: r["id"], label, ...(context ? { context } : {}) };
}

/** A provider from the window or the file, checked; null when it is not one. */
export function parseProvider(raw: unknown): ModelProvider | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	const name = isText(r["name"]) ? r["name"].trim().slice(0, 60) : "";
	const baseUrl = isText(r["baseUrl"]) ? cleanBaseUrl(r["baseUrl"]) : null;
	if (!isText(r["id"]) || !ID.test(r["id"]) || !name || !baseUrl) return null;
	const models: ApiModel[] = [];
	for (const item of Array.isArray(r["models"]) ? r["models"] : []) {
		const model = parseModel(item);
		if (model && models.length < MAX_PINNED && !models.some((m) => m.id === model.id)) models.push(model);
	}
	const preset = isText(r["preset"]) && r["preset"].length <= 40 ? r["preset"] : "custom";
	const api = r["api"] === "chat" || r["api"] === "responses" ? r["api"] : (PROVIDER_PRESETS.find((p) => p.id === preset)?.api ?? "responses");
	return {
		id: r["id"],
		name,
		preset,
		baseUrl,
		api,
		contextTokens: contextOf(r["contextTokens"]) ?? DEFAULT_CONTEXT,
		models,
	};
}

/** Models that answer no chat: embeddings, speech, pictures, filters. */
const NOT_CHAT = /embed|whisper|rerank|moderation|transcri|(^|[-_/.:])(tts|dall-e|imagen|veo|sora|realtime|image|orpheus)([-_/.:\d]|$)/i;
const NOT_CHAT_TYPES = new Set(["embedding", "image", "audio", "rerank", "moderation", "video", "transcribe"]);

/** A server's `GET /models` answer → its models, by name. Some add a display name and the context size. */
export function parseModelList(raw: unknown): ApiModel[] {
	// Together answers with the bare list.
	const data = Array.isArray(raw) ? raw : typeof raw === "object" && raw !== null ? (raw as { data?: unknown }).data : null;
	if (!Array.isArray(data)) return [];
	const models = data.flatMap((entry) => {
		if (typeof entry !== "object" || entry === null) return [];
		const e = entry as Record<string, unknown>;
		if (!isText(e["id"]) || NOT_CHAT.test(e["id"]) || (isText(e["type"]) && NOT_CHAT_TYPES.has(e["type"]))) return [];
		if ((e["capabilities"] as { completion_chat?: unknown } | undefined)?.completion_chat === false) return [];
		// Gemini lists "models/gemini-…" and takes the plain name.
		const id = e["id"].replace(/^models\//, "");
		const context = [e["context_length"], e["context_window"], e["max_context_length"], e["max_model_len"]].find((c) => contextOf(c));
		const model = parseModel({ id, label: e["display_name"] ?? (e["name"] === e["id"] ? id : e["name"]), context });
		return model ? [model] : [];
	});
	return models.sort((a, b) => a.label.localeCompare(b.label));
}
