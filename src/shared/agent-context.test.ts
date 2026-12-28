import { describe, expect, test } from "vitest";
import { stripTeezosContext, teezosContext, wrapForAgy } from "./agent-context.ts";

describe("teezosContext", () => {
	test("tells the agent it is inside TeezOS and how the user sees its replies", () => {
		const text = teezosContext({ agent: "claude", vaultPath: null });
		expect(text).toContain("TeezOS");
		expect(text).toMatch(/```svg/);
		expect(text).toMatch(/```scene3d/);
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

	test("one gh line when the GitHub CLI is signed in, none otherwise", () => {
		const signedIn = teezosContext({ agent: "codex", vaultPath: null, github: { installed: true, signedIn: true, login: "octocat", host: "github.com" } });
		const lines = signedIn.split("\n").filter((line) => line.includes("GitHub CLI"));
		expect(lines).toEqual(["GitHub CLI (`gh`) is installed and signed in as octocat: use it for PRs, issues, releases and the GitHub API."]);
		expect(teezosContext({ agent: "codex", vaultPath: null, github: { installed: true, signedIn: false } })).not.toContain("GitHub CLI");
		expect(teezosContext({ agent: "codex", vaultPath: null, github: null })).not.toContain("GitHub CLI");
		expect(teezosContext({ agent: "codex", vaultPath: null })).not.toContain("GitHub CLI");
	});

	test("Antigravity is told to end its turn after asking (the answer is the next message)", () => {
		expect(teezosContext({ agent: "agy", vaultPath: null })).toMatch(/end your turn/i);
		expect(teezosContext({ agent: "claude", vaultPath: null })).not.toMatch(/end your turn/i);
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
