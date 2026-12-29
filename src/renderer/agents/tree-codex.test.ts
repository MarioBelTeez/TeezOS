import { describe, expect, test } from "vitest";
import type { AgentRunStep, UiEvent } from "../../main/claude/events.ts";
import { EMPTY_CHAT, reduceChat } from "../chat/reduce.ts";
import { treeWants } from "../state/agent-tree.ts";
import { KIND_COLOR, KIND_ICON, KIND_LABEL, elapsedOf, stepOf } from "./AgentCard.tsx";
import { EMPTY_TREE, HIDE_AFTER_MS, MAX_STEPS, applyChatEvent, endChat, visibleRoots, type AgentTree } from "./tree.ts";
import { castFor } from "./world/cast.ts";
import { restOf } from "./world/character.ts";
import { currentStep } from "./world/NameTag.tsx";

type RunEvent = Extract<UiEvent, { kind: "agent-run" }>;

const meta = { chatId: "c1", title: "Chat", agent: "claude" as const, model: "opus" };
const command = { kind: "tool-start", sessionId: "s", toolUseId: "B", name: "Bash", input: { command: "codex exec x" }, parentToolUseId: null } as const;
const task = { kind: "tool-start", sessionId: "s", toolUseId: "A", name: "Agent", input: { description: "outer" }, parentToolUseId: null } as const;
const run = (extra: Partial<RunEvent> = {}): RunEvent => ({
	kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Fix the tests", model: "", state: "running", startedAt: 1, background: false, ...extra,
});
const step = (value: AgentRunStep, runId = "r1"): UiEvent => ({ kind: "agent-run-step", sessionId: "s", runId, step: value });
const tool = (id: string, input: Record<string, unknown> = { command: "npm test" }) => step({ type: "tool-start", id, name: "Bash", input });
const toolEnd = (id: string) => step({ type: "tool-end", id, isError: false });
const says = (text: string) => step({ type: "says", text });
const turnEnd = { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as const;
const stop = { kind: "turn-cancelled", sessionId: "s", durationMs: 1 } as const;
const failed = { kind: "run-error", sessionId: "s", reason: "crashed", message: "boom" } as unknown as UiEvent;

/** Applies the events one tick apart, the first at 1. */
const play = (events: readonly UiEvent[], from: AgentTree = EMPTY_TREE, at = 1): AgentTree => events.reduce((tree, event, i) => applyChatEvent(tree, meta, event, at + i), from);
const ID = "run-agent:r1";

/** What the chat's "N agents working" line counts (ChatPanel.tsx): everything that runs somewhere under its root. */
function working(tree: AgentTree): number {
	return tree.order.filter((id) => {
		if (tree.nodes[id]?.status !== "running") return false;
		let parent = tree.nodes[id]?.parentId ?? null;
		while (parent && parent !== "chat:c1") parent = tree.nodes[parent]?.parentId ?? null;
		return parent === "chat:c1";
	}).length;
}

describe("agent tree: a codex exec run", () => {
	// Claude Code runs commands one by one: a second agent's can wait long before Codex starts.
	test("says that it waits until its first step, on the card and on the map", () => {
		const seen = (tree: AgentTree) => [stepOf(tree.nodes[ID]!), currentStep(tree.nodes[ID]!)];
		const started = play([command, run()]);
		expect(seen(started)).toEqual(["Waiting for its first step…", "Waiting for its first step…"]);
		expect(seen(play([says("On it")], started, 9))).toEqual(["says: On it", "says: On it"]);
		expect(seen(play([run({ state: "done", durationMs: 5 })], started, 9))).toEqual(["", ""]);
	});

	test("appears under its chat at once, with a step in the chat's log", () => {
		const t = play([command, run({ startedAt: 1 })]);
		expect(t.nodes[ID]).toMatchObject({ parentId: "chat:c1", kind: "codex", title: "Fix the tests", model: "", status: "running", startedAt: 1, endedAt: null, background: false, steps: [] });
		expect(t.nodes["chat:c1"]?.steps.map((s) => s.text)).toEqual(["Bash: codex exec x", "Codex: Fix the tests"]);
	});

	test("one a subagent started sits under that subagent; an unknown one falls back to the chat", () => {
		const t = play([task, run({ parentToolUseId: "A" }), run({ runId: "r2", parentToolUseId: "gone" })]);
		expect(t.nodes[ID]?.parentId).toBe("tool:A");
		expect(t.nodes["tool:A"]?.current).toBe("Codex: Fix the tests");
		expect(t.nodes["run-agent:r2"]?.parentId).toBe("chat:c1");
	});

	test("an update changes the node and adds no second step; the same event again returns the same tree", () => {
		const t = play([command, run(), run({ model: "gpt-6.3-astra", startedAt: 5 })]);
		expect(t.nodes[ID]).toMatchObject({ model: "gpt-6.3-astra", startedAt: 5, status: "running" });
		expect(t.nodes["chat:c1"]?.steps).toHaveLength(2);
		expect(play([run({ model: "gpt-6.3-astra", startedAt: 5 })], t, 50)).toBe(t);
	});

	test("its end keeps Codex's own figure; the same end again changes nothing", () => {
		const end = run({ state: "failed", durationMs: 4321 });
		const t = play([command, run(), tool("t"), end]);
		const node = t.nodes[ID];
		expect(node).toMatchObject({ status: "failed", endedAt: 4, durationMs: 4321, activeTools: {} });
		expect(node && elapsedOf(node, 99_999)).toBe(4321);
		expect(play([end], t, 60)).toBe(t);
	});

	test("without a figure of its own it is timed by its start and its end", () => {
		const node = play([command, run({ startedAt: 1 }), run({ startedAt: 1, state: "done" })], EMPTY_TREE, 100).nodes[ID];
		expect(node && elapsedOf(node, 99_999)).toBe(101);
	});

	test("a late true result corrects the one the turn's end gave it, not when it ended", () => {
		const t = play([command, run(), turnEnd]);
		expect(t.nodes[ID]).toMatchObject({ status: "done", endedAt: 3 });
		expect(play([run({ state: "failed", durationMs: 7 })], t, 9).nodes[ID]).toMatchObject({ status: "failed", endedAt: 3, durationMs: 7 });
	});

	test("a resumed run works again with its log kept and a clean clock", () => {
		const t = play([command, run(), says("first"), run({ state: "done", durationMs: 9 }), run({ startedAt: 500 })]);
		expect(t.nodes[ID]).toMatchObject({ status: "running", startedAt: 500, endedAt: null });
		expect(t.nodes[ID]?.durationMs).toBeUndefined();
		expect(t.nodes[ID]?.steps.map((s) => s.text)).toEqual(["says: first"]);
		expect(play([says("again")], t, 501).nodes[ID]?.steps.map((s) => s.seq)).toEqual([0, 1]);
	});

	test("the chat's root is not restarted by it, nor made to run when it was not there", () => {
		const t = play([command, run({ background: true }), turnEnd]);
		const later = play([tool("t"), run({ background: true, model: "m" }), run({ background: true, model: "m", state: "done", durationMs: 5 })], t, 20);
		expect(later.nodes["chat:c1"]).toMatchObject({ status: "done", endedAt: 3 });
		expect(later.nodes[ID]).toMatchObject({ status: "done", endedAt: 22 });

		// The phone's server restarted while a background run went on.
		const alone = play([run({ background: true })]);
		expect(alone.nodes["chat:c1"]).toMatchObject({ status: "done", endedAt: 1 });
		expect(alone.nodes[ID]?.status).toBe("running");
		expect(visibleRoots(alone, HIDE_AFTER_MS * 2).map((n) => n.id)).toEqual(["chat:c1"]);
		// Or after it, a moment ago.
		const over = play([run({ state: "done", durationMs: 400 })], EMPTY_TREE, 1000);
		expect(over.nodes["chat:c1"]).toMatchObject({ status: "done", endedAt: 401 });
		expect(over.nodes[ID]).toMatchObject({ status: "done", endedAt: 401 });
		expect(play([run({ state: "done", durationMs: 400 })], EMPTY_TREE, HIDE_AFTER_MS + 1000)).toBe(EMPTY_TREE);
	});
});

describe("agent tree: what a codex exec run does", () => {
	test("says and tool calls become its steps, and a tool is active until it ends", () => {
		let t = play([command, run(), says("Looking\n at it"), tool("t1"), tool("t2", { command: "git diff" })]);
		expect(t.nodes[ID]?.steps.map((s) => s.text)).toEqual(["says: Looking at it", "Bash: npm test", "Bash: git diff"]);
		expect(Object.values(t.nodes[ID]?.activeTools ?? {})).toEqual(["Bash", "Bash"]);
		expect(t.nodes["chat:c1"]?.steps).toHaveLength(2);
		t = play([toolEnd("t1"), toolEnd("t2")], t, 10);
		expect(t.nodes[ID]).toMatchObject({ activeTools: {}, current: "Bash: git diff" });
		expect(play([toolEnd("t1")], t, 20)).toBe(t);
	});

	test("the live map shows it working while a tool runs and thinking in between", () => {
		const pose = (t: AgentTree) => {
			const node = t.nodes[ID];
			if (!node) throw new Error("no node");
			const member = { id: ID, parentId: "chat:c1", node, title: "", leads: false };
			return restOf(member, [member], false, 10);
		};
		const t = play([command, run()]);
		expect(pose(t)).toBe("thinking");
		expect(pose(play([tool("t")], t, 5))).toBe("working");
		expect(pose(play([tool("t"), toolEnd("t")], t, 5))).toBe("thinking");
	});

	test("a step for an unknown run, or one that says nothing, changes nothing", () => {
		const t = play([command, run(), run({ state: "done" })]);
		for (const event of [toolEnd("t"), step({ type: "says", text: "x" }, "other")]) expect(play([event], t, 9)).toBe(t);
		const live = play([command, run()]);
		expect(play([says(" \n ")], live, 9)).toBe(live);
	});

	test("its log is capped like any other", () => {
		const t = play([command, run(), ...Array.from({ length: MAX_STEPS + 20 }, (_, i) => says(`${i}`))]);
		expect(t.nodes[ID]?.steps).toHaveLength(MAX_STEPS);
	});
});

describe("agent tree: codex exec runs and their turn", () => {
	test("the turn's end keeps background runs and closes the others", () => {
		const t = play([command, run({ background: true }), run({ runId: "r2" }), turnEnd]);
		expect(t.nodes[ID]).toMatchObject({ status: "running", endedAt: null });
		expect(t.nodes["run-agent:r2"]?.status).toBe("done");
	});

	test("one that moves to the background after its launch outlives the turn too", () => {
		expect(play([command, run(), run({ background: true }), turnEnd]).nodes[ID]?.status).toBe("running");
	});

	test("Stop, a failed turn and closing the chat end it; one that turns out to be alive runs again on its first clock", () => {
		const live = play([command, run({ background: true })]);
		expect(play([failed], live, 9).nodes[ID]?.status).toBe("failed");
		expect(endChat(live, "c1", 9).nodes[ID]?.status).toBe("cancelled");
		const stopped = play([stop], live, 9);
		expect(stopped.nodes[ID]).toMatchObject({ status: "cancelled", endedAt: 9 });
		const alive = play([run({ background: true })], stopped, 10);
		expect(alive.nodes[ID]).toMatchObject({ status: "running", startedAt: 1, endedAt: null });
		expect(alive.nodes["chat:c1"]?.status).toBe("cancelled");
	});

	test("the chat's working counter counts them, also after the turn and under a subagent", () => {
		let t = play([command, run({ background: true }), run({ runId: "r2" }), task, run({ runId: "r3", parentToolUseId: "A" })]);
		expect(working(t)).toBe(4);
		t = play([turnEnd], t, 20);
		expect(working(t)).toBe(1);
		expect(working(play([run({ background: true, state: "done" })], t, 30))).toBe(0);
	});
});

describe("codex exec runs in the interface", () => {
	test("the tree is told about both kinds of event; the chat's own cards ignore them", () => {
		for (const event of [run(), tool("t")]) {
			expect(treeWants("c1", event)).toBe(true);
			expect(reduceChat(EMPTY_CHAT, event)).toBe(EMPTY_CHAT);
		}
	});

	test("Codex has a label, an icon and a colour no other kind has", () => {
		expect(KIND_LABEL.codex).toBe("Codex");
		for (const looks of [KIND_LABEL, KIND_ICON, KIND_COLOR]) expect(new Set(Object.values(looks)).size).toBe(Object.keys(looks).length);
	});

	test("Astra plays her own character", () => {
		expect(castFor("gpt-6.3-astra", false)).toBe("astra");
	});
});

test("a refused picture ends nothing: the turn and its runs carry on", () => {
	const chat = { chatId: "refused", title: "Chat", agent: "claude", model: "opus" } as const;
	const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "gpt-6.3-astra", state: "running", startedAt: 1, background: true } as const;
	const before = applyChatEvent(applyChatEvent(EMPTY_TREE, chat, { kind: "text-delta", sessionId: "s", text: "a" }, 1), chat, run, 2);
	expect(applyChatEvent(before, chat, { kind: "run-error", sessionId: "", reason: "bad-image", message: "" }, 3)).toBe(before);
});

test("an end told late closes a run that was thought to work, and adds none that ended long ago", () => {
	const chat = { chatId: "late", title: "Chat", agent: "claude", model: "opus" } as const;
	const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "", state: "running", startedAt: 1000, background: true } as const;
	const ended = { ...run, state: "done", durationMs: 500 } as const;
	const later = 2000 + HIDE_AFTER_MS;
	const started = applyChatEvent(applyChatEvent(EMPTY_TREE, chat, { kind: "text-delta", sessionId: "s", text: "a" }, 1), chat, run, 1000);
	expect(applyChatEvent(started, chat, ended, later).nodes["run-agent:r1"]).toMatchObject({ status: "done", durationMs: 500 });
	const fresh = applyChatEvent(EMPTY_TREE, chat, { kind: "text-delta", sessionId: "s", text: "a" }, later);
	expect(applyChatEvent(fresh, chat, ended, later)).toBe(fresh);
	expect(applyChatEvent(fresh, chat, ended, 5000).nodes["run-agent:r1"]).toMatchObject({ endedAt: 1500 });
});

test("two commands of one call that look the same are two steps", () => {
	const at = (event: UiEvent): UiEvent => ({ ...event, at: 3 }) as UiEvent;
	expect(play([command, run(), at(tool("a")), at(tool("b"))], EMPTY_TREE, 100).nodes[ID]?.steps).toHaveLength(2);
});

test("a step has the time its log gives it, and is not there twice when it is told again", () => {
	const at = (event: UiEvent, when: number): UiEvent => ({ ...event, at: when }) as UiEvent;
	const back = (event: UiEvent, when: number): UiEvent => ({ ...event, at: when, again: true }) as UiEvent;
	const t = play([command, run(), at(tool("t"), 3), at(says("ok"), 5), at(says("ahead"), 9999)], EMPTY_TREE, 100);
	expect(t.nodes[ID]?.steps.map((each) => each.at)).toEqual([3, 5, 104]);
	const told = play([back(says("ok"), 5)], play([command, run(), at(says("ok"), 5)], EMPTY_TREE, 100), 200);
	expect(told.nodes[ID]?.steps).toHaveLength(1);
	const again = play([back(tool("t"), 5), back(toolEnd("t"), 6)], play([command, run(), at(tool("t"), 5)], EMPTY_TREE, 100), 200);
	expect(again.nodes[ID]).toMatchObject({ activeTools: {}, steps: [{ text: "Bash: npm test" }] });
	expect(play([says("ok"), says("ok")], t, 200).nodes[ID]?.steps).toHaveLength(5);
});

test("steps told after a run's end are kept, and leave it ended", () => {
	const t = play([command, run(), run({ state: "done" }), tool("t"), says("ok"), toolEnd("t"), run({ state: "done", durationMs: 7 })]);
	expect(t.nodes[ID]).toMatchObject({ status: "done", durationMs: 7, activeTools: {} });
	expect(t.nodes[ID]?.steps.map((each) => each.text)).toEqual(["Bash: npm test", "says: ok"]);
});
