import { describe, expect, test } from "vitest";
import { filterCommands, mergeCommands, teezCommand } from "./commands.ts";

const cli = [
	{ name: "compact", description: "Compact the conversation", argumentHint: "" },
	{ name: "clear", description: "CLI clear", argumentHint: "" },
	{ name: "om-standup", description: "Morning kickoff", argumentHint: "" },
];

const OWN = ["btw", "checkpoint", "clear", "context", "cost", "council", "doctor", "effort", "learn", "mode", "model", "orchestrator", "plain", "resume", "rollback", "worktree"];
const HARNESS = ["checkpoint", "doctor", "learn", "rollback", "worktree"] as const;

describe("mergeCommands", () => {
	test("TeezAI's own come first and override the CLI's", () => {
		const items = mergeCommands(cli, "claude");
		expect(items.slice(0, OWN.length).map((i) => i.name)).toEqual(OWN);
		expect(items.find((i) => i.name === "clear")?.action).toBe("clear");
	});
	test("/remote-control is not offered (TeezOS Phone mirrors the chats instead)", () => {
		const withRc = [...cli, { name: "remote-control", description: "Remote Control", argumentHint: "" }];
		expect(mergeCommands(withRc, "claude").some((i) => i.name === "remote-control")).toBe(false);
	});
	test("other CLI commands are inserted as text", () => {
		const items = mergeCommands(cli, "claude");
		expect(items.find((i) => i.name === "om-standup")).toEqual({ name: "om-standup", description: "Morning kickoff", action: "insert" });
		expect(items.find((i) => i.name === "compact")?.action).toBe("insert");
	});
	test("Antigravity gets only what applies", () => {
		expect(mergeCommands(cli, "agy").map((i) => i.name)).toEqual(OWN.filter((n) => !["context", "cost", "resume"].includes(n)));
	});
	test("CLI commands after TeezAI's are sorted by name and keep their argument hint", () => {
		const items = mergeCommands([{ name: "review", description: "Review a PR", argumentHint: "<pr>" }, ...cli], "claude");
		expect(items.slice(OWN.length).map((i) => i.name)).toEqual(["compact", "om-standup", "review"]);
		expect(items.find((i) => i.name === "review")?.argumentHint).toBe("<pr>");
	});
});

describe("filterCommands", () => {
	const items = mergeCommands(cli, "claude");
	test("an empty query keeps the order", () => {
		expect(filterCommands(items, "")).toBe(items);
	});
	test("fuzzy matches the name, best first", () => {
		const names = filterCommands(items, "stand").map((i) => i.name);
		expect(names[0]).toBe("om-standup");
		expect(names).not.toContain("btw");
	});
	test("a query that matches nothing finds nothing", () => {
		expect(filterCommands(items, "zzzz")).toEqual([]);
	});
});

describe("teezCommand", () => {
	test("finds a typed TeezAI command and its argument", () => {
		expect(teezCommand("/btw what is this?", "claude")).toEqual({ action: "btw", argument: "what is this?" });
		expect(teezCommand("  /clear  ", "agy")).toEqual({ action: "clear", argument: "" });
		expect(teezCommand("/effort", "agy")).toEqual({ action: "effort", argument: "" });
	});
	test("runs the harness commands on every agent", () => {
		for (const agent of ["claude", "agy", "codex"] as const) {
			for (const name of HARNESS) expect(teezCommand(`/${name}`, agent)).toEqual({ action: name, argument: "" });
		}
	});
	test("passes the harness commands their argument", () => {
		expect(teezCommand("/checkpoint before the refactor", "claude")).toEqual({ action: "checkpoint", argument: "before the refactor" });
		expect(teezCommand("/doctor --fix", "codex")).toEqual({ action: "doctor", argument: "--fix" });
		expect(teezCommand("/learn release steps", "agy")).toEqual({ action: "learn", argument: "release steps" });
		expect(teezCommand("/worktree new-ui", "claude")).toEqual({ action: "worktree", argument: "new-ui" });
	});
	test("leaves CLI commands, Claude-only ones in Antigravity, and plain text alone", () => {
		expect(teezCommand("/compact", "claude")).toBeNull();
		expect(teezCommand("/context", "agy")).toBeNull();
		expect(teezCommand("hello /clear", "claude")).toBeNull();
	});
});
