import { describe, expect, it } from "vitest";
import { HELPER_WIDTH, clampWidth, parsePick, pickHelper } from "./helper.ts";
import type { ModelChoice } from "../../shared/models.ts";

const choices: ModelChoice[] = [
	{ id: "opus", label: "Opus", agent: "claude" },
	{ id: "sonnet", label: "Sonnet", agent: "claude" },
	{ id: "gpt-5", label: "GPT-5", agent: "codex" },
	{ id: "gemini-pro-high", label: "Gemini Pro", agent: "agy" },
];

describe("pickHelper", () => {
	it("prefers Claude, then Codex, then Gemini, on its first model", () => {
		expect(pickHelper(new Set(["claude", "codex", "agy"]), null, choices)).toEqual({ agent: "claude", model: "opus" });
		expect(pickHelper(new Set(["agy", "codex"]), null, choices)).toEqual({ agent: "codex", model: "gpt-5" });
		expect(pickHelper(new Set(["agy"]), null, choices)).toEqual({ agent: "agy", model: "gemini-pro-high" });
		expect(pickHelper(new Set(), null, choices)).toBeNull();
	});

	it("keeps the saved pick while its AI is ready", () => {
		expect(pickHelper(new Set(["claude", "agy"]), { agent: "claude", model: "sonnet" }, choices)).toEqual({ agent: "claude", model: "sonnet" });
		expect(pickHelper(new Set(["agy"]), { agent: "claude", model: "sonnet" }, choices)).toEqual({ agent: "agy", model: "gemini-pro-high" });
		expect(pickHelper(new Set(["claude"]), { agent: "claude", model: "retired" }, choices)).toEqual({ agent: "claude", model: "opus" });
	});

	it("reads only a well-formed saved pick", () => {
		expect(parsePick('{"agent":"codex","model":"gpt-5"}')).toEqual({ agent: "codex", model: "gpt-5" });
		expect(parsePick('{"agent":"x","model":"y"}')).toBeNull();
		expect(parsePick("{")).toBeNull();
		expect(parsePick(null)).toBeNull();
	});

	it("keeps the drawer between its limits and under 70% of the window", () => {
		expect(clampWidth(400, 1920)).toBe(400);
		expect(clampWidth(100, 1920)).toBe(HELPER_WIDTH.min);
		expect(clampWidth(5000, 1920)).toBe(HELPER_WIDTH.max);
		expect(clampWidth(800, 1000)).toBe(700);
		expect(clampWidth(Number.NaN, 1920)).toBe(HELPER_WIDTH.initial);
		expect(clampWidth(600, 300)).toBe(HELPER_WIDTH.min);
	});
});
