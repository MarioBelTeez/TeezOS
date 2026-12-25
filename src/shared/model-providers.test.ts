import { describe, expect, test } from "vitest";
import { PROVIDER_PRESETS, apiModelId, cleanBaseUrl, isLocalProvider, isModelId, parseApiModel, parseModelList, parseProvider, sameProvider } from "./model-providers.ts";

describe("provider model ids", () => {
	test("round-trip names with colons and slashes", () => {
		expect(parseApiModel(apiModelId("ollama", "qwen3-coder:30b"))).toEqual({ provider: "ollama", model: "qwen3-coder:30b" });
		expect(parseApiModel(apiModelId("openrouter", "qwen/qwen3-coder:free"))).toEqual({ provider: "openrouter", model: "qwen/qwen3-coder:free" });
	});

	test("plan models stay as strict as before, and a broken api: id is refused", () => {
		expect(["", "opus", "gpt-5.5-codex", "api:ollama:a/b"].map(isModelId)).toEqual([true, true, true, true]);
		expect(["a/b", "-x", "api:", "api:Bad:x", "api:ollama:a b", 'api:ollama:"x"'].map(isModelId)).toEqual([false, false, false, false, false, false]);
	});

	test("a chat can only move within its provider", () => {
		expect(sameProvider("api:ollama:a", "api:ollama:b")).toBe(true);
		expect(sameProvider("api:ollama:a", "api:lmstudio:a")).toBe(false);
		expect(sameProvider("gpt-5.5", "api:ollama:a")).toBe(false);
		expect(sameProvider("gpt-5.5", "")).toBe(true);
	});
});

describe("cleanBaseUrl", () => {
	test("https anywhere; plain http only on this PC or the local network", () => {
		for (const url of ["https://openrouter.ai/api/v1", "http://localhost:11434/v1", "http://192.168.1.20:1234/v1", "http://100.100.1.2:8000/v1", "http://gaming-pc:11434/v1", "http://[::1]:8080/v1"]) {
			expect(cleanBaseUrl(url)).toBe(url);
		}
		for (const url of ["http://example.com/v1", "http://172.32.0.1/v1", "ftp://localhost", "https://user:pw@x.com", "https://x.com/v1?key=1", "https://x.com/a%22b", "nope", ""]) {
			expect(cleanBaseUrl(url)).toBeNull();
		}
	});

	test("a pasted endpoint or trailing slash is trimmed to the API root", () => {
		expect(cleanBaseUrl(" http://localhost:1234/v1/ ")).toBe("http://localhost:1234/v1");
		expect(cleanBaseUrl("https://x.com/v1/chat/completions")).toBe("https://x.com/v1");
	});
});

test("parseModelList reads OpenAI and OpenRouter lists and drops embeddings and junk", () => {
	expect(parseModelList({ data: [{ id: "qwen3:8b" }, { id: "nomic-embed-text" }, { id: "a/b", name: "A B", context_length: 65536 }, 4, { id: "bad name" }] })).toEqual([
		{ id: "a/b", label: "A B", context: 65536 },
		{ id: "qwen3:8b", label: "qwen3:8b" },
	]);
	expect(parseModelList("<html>")).toEqual([]);
});

test("parseProvider fills the context in and drops repeated models", () => {
	expect(parseProvider({ id: "pc", name: " PC ", baseUrl: "http://10.0.0.2:8080/v1", contextTokens: 5, models: [{ id: "a" }, { id: "a" }, { id: "x y" }] })).toEqual({
		id: "pc",
		name: "PC",
	api: "responses",
		preset: "custom",
		baseUrl: "http://10.0.0.2:8080/v1",
		contextTokens: 32768,
		models: [{ id: "a", label: "a" }],
	});
	expect(parseProvider({ id: "Bad Id", name: "x", baseUrl: "https://x.com" })).toBeNull();
});

test("a provider saved before the API choice existed keeps working; presets know their own", () => {
	const base = { id: "x", name: "X", baseUrl: "https://x.com/v1" };
	expect(parseProvider(base)?.api).toBe("responses");
	expect(parseProvider({ ...base, preset: "deepseek" })?.api).toBe("chat");
	expect(parseProvider({ ...base, preset: "deepseek", api: "responses" })?.api).toBe("responses");
	expect(parseProvider({ ...base, api: "soap" })?.api).toBe("responses");
});

test("every preset is a valid provider, and tells local from cloud", () => {
	for (const p of PROVIDER_PRESETS) expect(parseProvider({ ...p, preset: p.id })).toMatchObject({ id: p.id, baseUrl: p.baseUrl, api: p.api });
	expect(PROVIDER_PRESETS.filter((p) => isLocalProvider(p)).map((p) => p.id)).toEqual(["ollama", "lmstudio", "llamacpp", "vllm", "jan"]);
	expect(isLocalProvider({ baseUrl: "http://192.168.1.20:11434/v1" })).toBe(true);
});

test("model lists in the providers' own shapes, without the ones that cannot chat", () => {
	expect(parseModelList([{ id: "org/llama", type: "chat", display_name: "Llama", context_length: 131072 }, { id: "org/flux", type: "image" }])).toEqual([{ id: "org/llama", label: "Llama", context: 131072 }]);
	expect(parseModelList({ data: [{ id: "models/gemini-3.8-flash" }, { id: "models/gemini-3.8-flash-image" }, { id: "models/veo-3" }] }).map((m) => m.id)).toEqual(["gemini-3.8-flash"]);
	expect(parseModelList({ data: [{ id: "llama-3.3-70b", context_window: 131072 }, { id: "whisper-large-v3" }, { id: "gpt-4o-mini-tts" }] })).toEqual([{ id: "llama-3.3-70b", label: "llama-3.3-70b", context: 131072 }]);
	expect(parseModelList({ data: [{ id: "a", name: "a", capabilities: { completion_chat: true }, max_context_length: 32768 }, { id: "b", capabilities: { completion_chat: false } }] }).map((m) => m.id)).toEqual(["a"]);
	expect(parseModelList({ data: [{ id: "llava-vision:7b" }, { id: "imagine-coder" }] })).toHaveLength(2);
});
