import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { agyLaunch } from "../agy/launch.ts";
import { KEY_ENV, ProviderManager } from "./manager.ts";

let dir: string;
let keys: Map<string, string>;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "teez-providers-"));
	keys = new Map();
});
const managers: ProviderManager[] = [];
afterEach(() => {
	for (const m of managers.splice(0)) m.close();
	rmSync(dir, { recursive: true, force: true });
});

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
function make(answers: Record<string, () => Response> = {}): { manager: ProviderManager; fetcher: ReturnType<typeof vi.fn> } {
	const fetcher = vi.fn(async (url: string, _init: RequestInit) => {
		const answer = Object.entries(answers).find(([path]) => url.endsWith(path));
		if (!answer) throw new TypeError("fetch failed");
		return answer[1]();
	});
	const access = { get: (id: string) => keys.get(id) ?? null, set: (id: string, v: string) => void keys.set(id, v), remove: (id: string) => void keys.delete(id) };
	const manager = new ProviderManager(join(dir, "providers.json"), access, fetcher);
	managers.push(manager);
	return { manager, fetcher };
}
const ollama = { id: "ollama", name: "Ollama", preset: "ollama", baseUrl: "http://localhost:11434/v1", models: [{ id: "qwen3:8b" }] };
const router = { id: "openrouter", name: "OpenRouter", preset: "openrouter", baseUrl: "https://openrouter.ai/api/v1", contextTokens: 128000, models: [{ id: "a/b", context: 65536 }] };

describe("ProviderManager", () => {
	test("keeps providers across restarts and never writes a key to the file", () => {
		make().manager.save(router, "sk-secret");
		expect(make().manager.list().map((p) => p.id)).toEqual(["openrouter"]);
		expect(readFileSync(join(dir, "providers.json"), "utf8")).not.toContain("sk-secret");
	});

	test("a saved key does not follow the provider to another server", () => {
		const { manager } = make();
		manager.save(router, "sk-secret");
		manager.save({ ...router, baseUrl: "https://openrouter.ai/api/v2" });
		expect(manager.hasKey("openrouter")).toBe(true);
		manager.save({ ...router, baseUrl: "https://elsewhere.example/v1" });
		expect(manager.hasKey("openrouter")).toBe(false);
	});

	test("launch points Codex at the provider, with the key only in the environment", () => {
		const { manager } = make();
		manager.save(router, "sk-secret");
		const launch = manager.launch("api:openrouter:a/b");
		if (!launch || "error" in launch) throw new Error("no launch");
		expect(launch.env).toEqual({ [KEY_ENV]: "sk-secret" });
		expect(launch.args.join(" ")).not.toContain("sk-secret");
		expect(launch.args).toContain("model_provider=teez_openrouter");
		expect(launch.args).toContain("model_providers.teez_openrouter.base_url=https://openrouter.ai/api/v1");
		expect(launch.args).toContain("model_context_window=65536");
		expect(launch.args).toContain(`shell_environment_policy.exclude=['${KEY_ENV}']`);
	});

	test("its arguments go through the hidden Windows console, so no window flashes", () => {
		const { manager } = make();
		manager.save(router, "k");
		const launch = manager.launch("api:openrouter:a/b");
		if (!launch || "error" in launch) throw new Error("no launch");
		expect(agyLaunch("C:\\codex.exe", ["app-server", ...launch.args], "win32", undefined).verbatim).toBe(true);
	});

	test("a local server without a key gets none; plan models and removed providers are told apart", () => {
		const { manager } = make();
		manager.save(ollama);
		const launch = manager.launch("api:ollama:qwen3:8b");
		expect(launch && "args" in launch ? [launch.env, launch.args.join(" ").includes("env_key")] : null).toEqual([{}, false]);
		expect(manager.launch("gpt-5.5")).toBeNull();
		expect(manager.launch("")).toBeNull();
		expect(manager.launch("api:gone:x")).toHaveProperty("error");
		manager.save(router);
		expect(manager.launch("api:openrouter:a/b")).toHaveProperty("error");
	});
});

test("a chat API provider goes through the translator, and Codex never gets its key", async () => {
	const { manager } = make();
	manager.save({ id: "deepseek", name: "DeepSeek", preset: "deepseek", baseUrl: "https://api.deepseek.com/v1", models: [{ id: "m" }] }, "sk-secret");
	await vi.waitFor(() => expect(manager.launch("api:deepseek:m")).toHaveProperty("args"));
	const launch = manager.launch("api:deepseek:m");
	if (!launch || "error" in launch) throw new Error("no launch");
	expect(launch.args.join(" ")).toMatch(/base_url=http:\/\/127\.0\.0\.1:\d+\/deepseek /);
	expect(launch.env[KEY_ENV]).toMatch(/^[0-9a-f]{48}$/);
	expect(JSON.stringify(launch)).not.toContain("sk-secret");
	expect(agyLaunch("C:\\codex.exe", ["app-server", ...launch.args], "win32", undefined).verbatim).toBe(true);
});

test("a chat on Codex's record gets its TeezOS model name back", () => {
	const { manager } = make();
	manager.save({ ...ollama, id: "gaming-pc" });
	expect(manager.modelOf("teez_gaming_pc", "qwen3:8b")).toBe("api:gaming-pc:qwen3:8b");
	expect(manager.modelOf("teez_old_one", "x")).toBe("api:old-one:x");
	expect(manager.modelOf("openai", "gpt-5.5")).toBe("gpt-5.5");
});

describe("test()", () => {
	const list = (): Response => json(200, { data: [{ id: "qwen3:8b" }] });

	test("lists the models when the Responses API is there", async () => {
		for (const answer of [json(400, { error: "input is required" }), json(404, { error: { message: "model '' not found" } })]) {
			const { manager } = make({ "/models": list, "/responses": () => answer });
			manager.save(ollama);
			expect(await manager.test("ollama")).toMatchObject({ ok: true, models: [{ id: "qwen3:8b" }] });
		}
	});

	const missing = [json(404, { detail: "Not Found" }), json(405, {}), json(200, { error: "Unexpected endpoint or method. (POST /v1/responses)" })];

	test("switches to the chat API when that is all the server has, and remembers it", async () => {
		for (const answer of missing) {
			const { manager } = make({ "/models": list, "/responses": () => answer.clone(), "/chat/completions": () => json(400, { error: "messages is required" }) });
			manager.save({ ...ollama, api: "responses" });
			expect(await manager.test("ollama")).toMatchObject({ ok: true, models: [{ id: "qwen3:8b" }] });
			expect(make().manager.list()[0]?.api).toBe("chat");
		}
	});

	test("says so when the server has neither", async () => {
		for (const answer of missing) {
			const { manager } = make({ "/models": list, "/responses": () => answer.clone(), "/chat/completions": () => answer.clone() });
			manager.save(ollama);
			expect(await manager.test("ollama")).toMatchObject({ ok: false, text: expect.stringMatching(/no chat API/) });
			expect(manager.list()[0]?.api).toBe("responses");
		}
	});

	test("compatibility mode asks only for the chat API", async () => {
		const { manager, fetcher } = make({ "/models": list, "/chat/completions": () => json(400, {}) });
		manager.save({ ...ollama, api: "chat" });
		expect((await manager.test("ollama")).ok).toBe(true);
		expect(fetcher.mock.calls.map((c) => c[0]).some((u) => String(u).endsWith("/responses"))).toBe(false);
	});

	test("explains a refused key and a server that is off, and sends the key without following redirects", async () => {
		const { manager, fetcher } = make({ "/models": () => json(401, {}) });
		manager.save(router, "sk-1");
		expect((await manager.test("openrouter")).text).toMatch(/refused the key/);
		expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", headers: { Authorization: "Bearer sk-1" } });
		const off = make();
		off.manager.save(ollama);
		expect((await off.manager.test("ollama")).text).toMatch(/Is the server running/);
	});
});
