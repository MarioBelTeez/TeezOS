import { describe, expect, test } from "vitest";
import { stripTeezosContext, teezosContext, wrapForAgy } from "./agent-context.ts";

describe("teezosContext", () => {
	test("tells the agent it is inside TeezOS and how the user sees its replies", () => {
		const text = teezosContext({ agent: "claude", vaultPath: null });
		expect(text).toContain("TeezOS");
		expect(text).toMatch(/```svg/);
		expect(text).toMatch(/inline code/i);
		expect(text.length).toBeLessThan(3000);
	});

	test("names the other agents that may share the folder", () => {
		expect(teezosContext({ agent: "codex", vaultPath: null })).toMatch(/Claude.*Antigravity|Antigravity.*Claude/);
		expect(teezosContext({ agent: "agy", vaultPath: null })).toMatch(/Claude.*Codex|Codex.*Claude/);
	});

	test("points at the Brain vault only when there is one", () => {
		expect(teezosContext({ agent: "claude", vaultPath: "C:\\Users\\a\\TeezMind" })).toContain("C:\\Users\\a\\TeezMind");
		expect(teezosContext({ agent: "claude", vaultPath: null })).not.toMatch(/Brain vault is at/);
	});

	test("Antigravity is told to ask in plain text (its question tool comes back blank)", () => {
		expect(teezosContext({ agent: "agy", vaultPath: null })).toMatch(/plain text/i);
	});
});

describe("Antigravity's copy rides on the first message", () => {
	test("wrapped, then stripped back to exactly what the user typed", () => {
		const wrapped = wrapForAgy("fix the build", teezosContext({ agent: "agy", vaultPath: null }));
		expect(wrapped).toContain("TeezOS");
		expect(wrapped.endsWith("fix the build")).toBe(true);
		expect(stripTeezosContext(wrapped)).toBe("fix the build");
	});

	test("text without it is left alone", () => {
		expect(stripTeezosContext("hello")).toBe("hello");
	});
});
