import { describe, expect, test } from "vitest";
import { CLAUDE_CHOICES, claudeChoicesFrom } from "./models.ts";

// What Claude Code 2.1.316 answered on 2026-12-22 (supportedModels()).
const ROWS = [
	{ value: "default", resolvedModel: "claude-sonnet-5-5", displayName: "Default (recommended)" },
	{ value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5" },
	{ value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5" },
	{ value: "claude-fable-5-2", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2" },
	{ value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5" },
	{ value: "fable", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1" },
	{ value: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" },
	{ value: "claude-opus-5", displayName: "Opus 5" },
	{ value: "claude-opus-4-8", displayName: "Opus 4.8" },
];

describe("claudeChoicesFrom", () => {
	test("offers the current models with Claude Code's own names, not the older ones", () => {
		expect(claudeChoicesFrom(ROWS).map((c) => `${c.id}=${c.label}`)).toEqual([
			"opus=Opus 5.5",
			"sonnet=Sonnet 5.5",
			"claude-fable-5-2=Fable 5.2",
			"haiku=Haiku 5.5",
			"fable=Fable 5.1",
		]);
	});

	test("a new release shows up by itself", () => {
		const next = [{ value: "opus", displayName: "Opus 5.6" }, ...ROWS.slice(2)];
		expect(claudeChoicesFrom(next)[0]).toEqual({ id: "opus", label: "Opus 5.6", agent: "claude" });
	});

	test("no answer falls back to the plain aliases", () => {
		expect(claudeChoicesFrom(null)).toBe(CLAUDE_CHOICES);
		expect(claudeChoicesFrom([])).toBe(CLAUDE_CHOICES);
		expect(claudeChoicesFrom([{ value: "default", displayName: "Default" }])).toBe(CLAUDE_CHOICES);
	});
});
