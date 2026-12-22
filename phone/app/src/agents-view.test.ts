import { describe, expect, it } from "vitest";
import type { Run } from "../../../runner/src/types.ts";
import type { MirrorAgentNode, MirrorAgents } from "../../../src/shared/mirror.ts";
import { agentRows, elapsed, needsYou, nodeTone, runTone } from "./agents-view.ts";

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
	it("puts PC chats and automation runs in one list, newest root first, each with its subtree", () => {
		const tree = agents([
			node("chat:a", { startedAt: 5 * 60_000, title: "fix build" }),
			node("tool:t1", { parentId: "chat:a", kind: "subagent", depth: 1, chatId: "a", title: "Find the test", current: "Bash: npm test" }),
			node("chat:b", { startedAt: 1 * 60_000, status: "done", endedAt: 2 * 60_000, title: "plan" }),
		]);
		const rows = agentRows(tree, [run("r1", { startedAt: 3 * 60_000, endedAt: 4 * 60_000 })], "all", NOW);
		expect(rows.map((r) => [r.key, r.depth])).toEqual([
			["chat:a", 0],
			["tool:t1", 1],
			["run:r1", 0],
			["chat:b", 0],
		]);
		expect(rows[1]).toMatchObject({ chatId: "a", runId: null, current: "Bash: npm test", detail: "Subagent · opus", tone: "live", status: "Running" });
		expect(rows[2]).toMatchObject({ chatId: null, runId: "r1", title: "Nightly", status: "Done", detail: "Automation · schedule", current: "All good." });
		expect(rows[3]).toMatchObject({ tone: "ok", time: "took 1m" });
	});

	it("keeps what the Runs tab showed for a run: status, trigger, when it started, how long it took, and its failure", () => {
		const [row] = agentRows(null, [run("r2", { status: "error", trigger: "manual", startedAt: NOW - 2 * 3600_000, endedAt: NOW - 2 * 3600_000 + 90_000, error: "exit 1\nstack" })], "all", NOW);
		expect(row).toMatchObject({ status: "Failed", tone: "bad", detail: "Automation · manual", time: "2 h ago · took 1m", current: "exit 1 stack" });
		const [running] = agentRows(null, [run("r3", { status: "running", startedAt: NOW - 30_000, endedAt: null })], "all", NOW);
		expect(running).toMatchObject({ status: "Running", tone: "live", time: "just now · 30s", current: "" });
	});

	it("filters to the chats that need the user, with their subtree", () => {
		const tree = agents([
			node("chat:a", { waiting: true }),
			node("tool:t1", { parentId: "chat:a", kind: "subagent", depth: 1, chatId: "a" }),
			node("chat:b"),
		]);
		const rows = agentRows(tree, [run("r1")], "needs-you", NOW);
		expect(rows.map((r) => r.key)).toEqual(["chat:a", "tool:t1"]);
		expect(rows[0]).toMatchObject({ status: "Needs you", tone: "warn" });
		expect(needsYou(tree)).toBe(1);
		expect(needsYou(null)).toBe(0);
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
