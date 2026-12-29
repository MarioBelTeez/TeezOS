import { describe, expect, it } from "vitest";
import type { Run } from "../../../runner/src/types.ts";
import type { MirrorAgentNode, MirrorAgents, MirrorUsage } from "../../../src/shared/mirror.ts";
import { agentRows, elapsed, limitGroups, needsYou, nodeTone, resetClock, runRows, runTone, untilReset } from "./agents-view.ts";

const node = (id: string, extra: Partial<MirrorAgentNode> = {}): MirrorAgentNode => ({
	id,
	parentId: null,
	kind: "chat",
	title: id,
	model: "opus",
	status: "running",
	startedAt: 0,
	endedAt: null,
	current: "",
	depth: 0,
	chatId: id.replace("chat:", ""),
	waiting: false,
	...extra,
});

const run = (id: string, extra: Partial<Run> = {}): Run => ({
	id,
	jobId: "j1",
	jobName: "Nightly",
	trigger: "schedule",
	status: "ok",
	startedAt: 0,
	endedAt: 60_000,
	result: "All good.",
	costUsd: 0,
	error: "",
	git: "",
	...extra,
});

const NOW = 10 * 60_000;
const agents = (nodes: MirrorAgentNode[]): MirrorAgents => ({ connected: true, now: NOW, nodes });

describe("agentRows", () => {
	it("each Orchestrator with its subagents and workers nested under it, plain chats on their own, with friendly model names", () => {
		const tree = agents([
			node("chat:plain", { startedAt: 6 * 60_000, title: "question", model: "sonnet" }),
			node("chat:lead", { startedAt: 5 * 60_000, title: "ship it", role: "lead", model: "claude-opus-5-6", agent: "claude" }),
			node("tool:t1", { parentId: "chat:lead", kind: "subagent", depth: 1, chatId: "lead", title: "Find the test", current: "Bash: npm test", model: "claude-opus-5-6" }),
			node("chat:w1", { parentId: "chat:lead", depth: 1, chatId: "w1", title: "fix tests", role: "worker", model: "gpt-5.5-codex", agent: "codex" }),
			node("chat:w2", { parentId: "chat:lead", depth: 1, chatId: "w2", title: "docs", role: "worker", model: "", agent: "agy", status: "done", startedAt: 5 * 60_000, endedAt: 6 * 60_000 }),
		]);
		const rows = agentRows(tree, "all", NOW);
		expect(rows.map((r) => [r.key, r.depth, r.kind, r.model])).toEqual([
			["chat:plain", 0, "Chat", "Sonnet"],
			["chat:lead", 0, "Orchestrator", "Opus 5.6"],
			["tool:t1", 1, "Subagent", "Opus 5.6"],
			["chat:w1", 1, "Worker", "GPT-5.5 Codex"],
			["chat:w2", 1, "Worker", "Gemini default"],
		]);
		expect(rows[2]).toMatchObject({ chatId: "lead", current: "Bash: npm test", tone: "live", status: "Running" });
		expect(rows[4]).toMatchObject({ chatId: "w2", tone: "ok", status: "Done", time: "took 1m" });
	});

	it("a codex exec run says Codex, its model by name, and Codex's own figure for how long it took", () => {
		const codex = { parentId: "chat:a", kind: "codex", depth: 1, chatId: "a", agent: "codex" } as const;
		const rows = agentRows(
			agents([
				node("chat:a"),
				node("run-agent:r1", { ...codex, model: "" }),
				node("run-agent:r2", { ...codex, model: "gpt-6.3-astra", status: "done", endedAt: 9 * 60_000, durationMs: 3 * 60_000 }),
				// The PC's clock a little ahead of the server's.
				node("run-agent:r3", { ...codex, startedAt: NOW + 2000 }),
			]),
			"all",
			NOW,
		);
		expect(rows.slice(1).map((r) => [r.kind, r.model, r.time])).toEqual([
			["Codex", "Codex default", "10m"],
			["Codex", "GPT-6.3 Astra", "took 3m"],
			["Codex", "Opus", "0s"],
		]);
	});

	it("filters to the trees with a chat that needs the user, a waiting worker keeping its Orchestrator", () => {
		const tree = agents([
			node("chat:a", { waiting: true }),
			node("tool:t1", { parentId: "chat:a", kind: "subagent", depth: 1, chatId: "a" }),
			node("chat:b"),
			node("chat:lead", { role: "lead" }),
			node("chat:w1", { parentId: "chat:lead", depth: 1, chatId: "w1", role: "worker", waiting: true }),
		]);
		const rows = agentRows(tree, "needs-you", NOW);
		expect(rows.map((r) => r.key)).toEqual(["chat:a", "tool:t1", "chat:lead", "chat:w1"]);
		expect(rows[0]).toMatchObject({ status: "Needs you", tone: "warn" });
		expect(needsYou(tree)).toBe(2);
		expect(needsYou(null)).toBe(0);
	});
});

describe("limitGroups", () => {
	const usage: MirrorUsage = {
		at: NOW,
		providers: [
			{ id: "claude", name: "Claude", fiveHour: { pct: 41.6, resetsAt: NOW + 2 * 3600_000 + 14 * 60_000 }, weekly: { pct: 92, resetsAt: null }, extra: [{ label: "Opus week", window: { pct: 80, resetsAt: null } }] },
			{ id: "codex", name: "Codex", fiveHour: null, weekly: null, extra: [] },
		],
	};

	it("every AI with its 5-hour window and its week, % used and when it resets; missing windows say so", () => {
		const groups = limitGroups(usage, NOW);
		expect(groups.map((g) => g.name)).toEqual(["Claude", "Codex"]);
		expect(groups[0]?.rows).toEqual([
			{ label: "5-hour", pct: 42, resets: expect.stringMatching(/^resets in 2h 14m · \d\d:\d\d$/), tone: "ok" },
			{ label: "Weekly", pct: 92, resets: "", tone: "bad" },
			{ label: "Opus week", pct: 80, resets: "", tone: "warn" },
		]);
		expect(groups[1]?.rows.map((r) => [r.label, r.pct])).toEqual([
			["5-hour", null],
			["Weekly", null],
		]);
	});

	it("nothing before the PC has sent its limits", () => {
		expect(limitGroups(null, NOW)).toEqual([]);
		expect(limitGroups(undefined, NOW)).toEqual([]);
	});

	it("a reset more than a day off names the weekday", () => {
		expect(resetClock(NOW + 3 * 86_400_000, NOW)).toMatch(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d$/);
		expect(untilReset(NOW + 3 * 86_400_000 + 4 * 3600_000, NOW)).toBe("3d 4h");
	});
});

describe("runRows (automations, in the Server tab)", () => {
	it("keeps what the Runs tab showed: status, trigger, when it started, how long it took, and its failure; newest first", () => {
		const rows = runRows(
			[
				run("r1", { startedAt: NOW - 5 * 3600_000, endedAt: NOW - 5 * 3600_000 + 60_000 }),
				run("r2", { status: "error", trigger: "manual", startedAt: NOW - 2 * 3600_000, endedAt: NOW - 2 * 3600_000 + 90_000, error: "exit 1\nstack" }),
				run("r3", { status: "running", startedAt: NOW - 30_000, endedAt: null }),
			],
			NOW,
		);
		expect(rows.map((r) => r.id)).toEqual(["r3", "r2", "r1"]);
		expect(rows[0]).toMatchObject({ status: "Running", tone: "live", detail: "schedule · just now · 30s", current: "" });
		expect(rows[1]).toMatchObject({ status: "Failed", tone: "bad", detail: "manual · 2 h ago · took 1m", current: "exit 1 stack" });
		expect(rows[2]).toMatchObject({ status: "Done", current: "All good." });
	});
});

describe("tones and times", () => {
	it("draws running, needs you, done, failed and cancelled apart", () => {
		expect(nodeTone("running", false)).toBe("live");
		expect(nodeTone("running", true)).toBe("warn");
		expect(nodeTone("done", false)).toBe("ok");
		expect(nodeTone("failed", false)).toBe("bad");
		expect(nodeTone("cancelled", false)).toBe("idle");
		expect(runTone("timeout")).toBe("bad");
		expect(runTone("cancelled")).toBe("idle");
	});

	it("says how long it has run, or took", () => {
		expect(elapsed(0, null, 125_000)).toBe("2m");
		expect(elapsed(0, 45_000, NOW)).toBe("took 45s");
	});
});
