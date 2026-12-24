import { describe, expect, test } from "vitest";
import { friendlyModel } from "./model-names.ts";

describe("friendlyModel", () => {
	test("Claude ids, new and old style, with dates, thinking and a 1M context", () => {
		expect(friendlyModel("claude-opus-5-6")).toBe("Opus 5.6");
		expect(friendlyModel("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
		expect(friendlyModel("claude-sonnet-4-20250514")).toBe("Sonnet 4");
		expect(friendlyModel("claude-3-5-haiku-20241022")).toBe("Haiku 3.5");
		expect(friendlyModel("claude-sonnet-4-5-thinking")).toBe("Sonnet 4.5 (thinking)");
		expect(friendlyModel("claude-opus-5-6[1m]")).toBe("Opus 5.6 (1M)");
	});

	test("Claude Code's aliases", () => {
		expect(friendlyModel("opus")).toBe("Opus");
		expect(friendlyModel("sonnet")).toBe("Sonnet");
		expect(friendlyModel("haiku")).toBe("Haiku");
		expect(friendlyModel("fable")).toBe("Fable");
		expect(friendlyModel("opus[1m]")).toBe("Opus (1M)");
	});

	test("Gemini, with its thinking level", () => {
		expect(friendlyModel("gemini-3.8-flash-high")).toBe("Gemini 3.8 Flash · high");
		expect(friendlyModel("gemini-3-pro")).toBe("Gemini 3 Pro");
		expect(friendlyModel("gemini-2.5-flash-lite")).toBe("Gemini 2.5 Flash Lite");
	});

	test("Codex (GPT) models", () => {
		expect(friendlyModel("gpt-5.5-codex")).toBe("GPT-5.5 Codex");
		expect(friendlyModel("gpt-5.2")).toBe("GPT-5.2");
		expect(friendlyModel("gpt-5.1-codex-mini")).toBe("GPT-5.1 Codex Mini");
	});

	test("an empty id is the agent's default; anything unknown stays as it came", () => {
		expect(friendlyModel("", "claude")).toBe("Claude default");
		expect(friendlyModel("", "agy")).toBe("Gemini default");
		expect(friendlyModel("", "codex")).toBe("Codex default");
		expect(friendlyModel("")).toBe("Default");
		expect(friendlyModel("o4-mini")).toBe("o4-mini");
		expect(friendlyModel("some-future-model")).toBe("some-future-model");
	});
});
