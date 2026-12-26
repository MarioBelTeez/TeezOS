import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { EventConverter, type UiEvent } from "../../main/claude/events.ts";
import { CodexEventConverter } from "../../main/codex/events.ts";
import { EMPTY_CHAT, reduceChat } from "../chat/reduce.ts";
import { EMPTY_TREE, HIDE_AFTER_MS, applyChatEvent, endChat, visibleRoots, type AgentTree } from "./tree.ts";

const meta = { chatId: "c1", title: "Chat", agent: "claude" as const, model: "opus" };
const start = (toolUseId: string, name: string, input: Record<string, unknown>, parentToolUseId: string | null = null) =>
	({ kind: "tool-start", sessionId: "s", toolUseId, name, input, parentToolUseId }) as const;
const end = (toolUseId: string, isError = false) => ({ kind: "tool-end", sessionId: "s", toolUseId, isError, content: "", parentToolUseId: null }) as const;
const receipt = (toolUseId: string) => ({ ...end(toolUseId), launched: true }) as const;
const task = (toolUseId: string, state: "running" | "done" | "failed" | "cancelled") => ({ kind: "task-state", sessionId: "s", toolUseId, state }) as const;
const says = (parentToolUseId: string) => ({ kind: "subagent-text", sessionId: "s", parentToolUseId, text: "still here" }) as const;
const turnEnd = { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as const;
const stop = { kind: "turn-cancelled", sessionId: "s", durationMs: 1 } as const;

/** Applies the events one tick apart, the first at 1. */
const play = (events: readonly UiEvent[], from: AgentTree = EMPTY_TREE, at = 1): AgentTree => events.reduce((tree, event, i) => applyChatEvent(tree, meta, event, at + i), from);

/** A recorded run's events, and the status of its Agent call after each. */
function replay(name: string): { readonly event: UiEvent; readonly status: string | undefined }[] {
	const converter = new EventConverter();
	const lines = readFileSync(join(import.meta.dirname, "../../main/claude/__fixtures__", `${name}.ndjson`), "utf-8").split("\n").filter(Boolean);
	let tree = EMPTY_TREE;
	return lines
		.flatMap((line) => converter.push(JSON.parse(line)))
		.map((event, i) => {
			tree = applyChatEvent(tree, meta, event, i);
			return { event, status: tree.nodes["tool:toolu_agent"]?.status };
		});
}

const launched = [start("A", "Agent", { description: "x" }), task("A", "running"), receipt("A")];

describe("agent tree: background agents", () => {
	test("a recorded background agent runs until its own end, not until its launch receipt", () => {
		const steps = replay("background-agent");
		const own = steps.filter(({ event }) => event.kind === "tool-end" || event.kind === "subagent-text" || event.kind === "task-state");
		expect(own.map(({ event, status }) => `${event.kind} ${status}`)).toEqual(["task-state running", "tool-end running", "tool-end running", "subagent-text running", "task-state done"]);
	});

	test("a recorded foreground agent ends with its result, and runs again when it is resumed", () => {
		const own = replay("resumed-agent").filter(({ event }) => event.kind !== "tool-start");
		expect(own.map(({ event, status }) => `${event.kind} ${status}`)).toEqual(["tool-end done", "task-state running", "tool-end running", "subagent-text running", "task-state done"]);
	});

	test("the chat's turn ends without it; its steps do not reopen the chat, and its end closes it", () => {
		let t = play([...launched, turnEnd, says("A"), start("R", "Read", { file_path: "a.ts" }, "A")]);
		expect(t.nodes["chat:c1"]?.status).toBe("done");
		expect(t.nodes["tool:A"]).toMatchObject({ status: "running", endedAt: null, current: "Read: a.ts" });
		t = play([task("A", "failed")], t, 20);
		expect(t.nodes["tool:A"]).toMatchObject({ status: "failed", endedAt: 20 });
		expect(play([task("A", "failed")], t, 21)).toBe(t);
	});

	test("the receipt and the start may come in either order, or the start not at all", () => {
		const [call] = launched;
		if (!call) throw new Error("no call");
		for (const events of [launched, [call, receipt("A"), task("A", "running")], [call, receipt("A")]]) {
			const t = play([...events, turnEnd]);
			expect(t.nodes["tool:A"]).toMatchObject({ status: "running", startedAt: 1 });
			expect(play([task("A", "done")], t, 9).nodes["tool:A"]).toMatchObject({ status: "done", endedAt: 9 });
		}
	});

	test("an agent that finished before its receipt stays finished", () => {
		const t = play([start("A", "Agent", {}), task("A", "running"), task("A", "done"), receipt("A")]);
		expect(t.nodes["tool:A"]).toMatchObject({ status: "done", endedAt: 3 });
	});

	test("a background launch that failed is failed", () => {
		expect(play([start("A", "Agent", {}), end("A", true)]).nodes["tool:A"]?.status).toBe("failed");
	});

	test("a background agent outlives the agent that started it; foreground ones end with it", () => {
		const t = play([
			start("A", "Agent", { description: "outer" }),
			start("B", "Agent", { description: "background" }, "A"),
			task("B", "running"),
			receipt("B"),
			start("C", "Agent", { description: "foreground" }, "A"),
			end("A"),
		]);
		expect(t.nodes["tool:A"]?.status).toBe("done");
		expect(t.nodes["tool:B"]?.status).toBe("running");
		expect(t.nodes["tool:C"]?.status).toBe("done");
		expect(play([task("B", "done")], t, 9).nodes["tool:B"]).toMatchObject({ status: "done", endedAt: 9 });
	});

	test("Stop and closing the chat cancel it, and a late end changes nothing", () => {
		const running = play([...launched, turnEnd]);
		const stopped = play([stop], running, 9);
		expect(stopped.nodes["tool:A"]).toMatchObject({ status: "cancelled", endedAt: 9 });
		expect(play([task("A", "cancelled")], stopped, 10)).toBe(stopped);
		expect(endChat(running, "c1", 9).nodes["tool:A"]).toMatchObject({ status: "cancelled", endedAt: 9 });
	});

	test("an agy run started by a background shell call runs until the command ends", () => {
		const t = play([start("G", "Bash", { command: "agy -p x", run_in_background: true }), task("G", "running"), receipt("G"), turnEnd]);
		expect(t.nodes["tool:G"]).toMatchObject({ kind: "antigravity", status: "running" });
		expect(play([task("G", "done")], t, 9).nodes["tool:G"]).toMatchObject({ status: "done", endedAt: 9 });
	});

	test("a background shell launch frees its caller without creating an agent", () => {
		const t = play([start("B", "Bash", { command: "npm run dev" })]);
		const next = play([task("B", "running"), receipt("B"), task("B", "done")], t);
		expect(next.order).toEqual(t.order);
		expect(next.nodes["chat:c1"]?.activeTools).toEqual({});
	});

	test("a finished chat is not marked running by a background task", () => {
		const chat = reduceChat(EMPTY_CHAT, turnEnd);
		expect(reduceChat(chat, task("A", "running"))).toBe(chat);
	});

	test("a finished chat stays in view while an agent under it still works", () => {
		const t = play([...launched, turnEnd]);
		const later = HIDE_AFTER_MS + 100;
		expect(visibleRoots(t, later).map((n) => n.id)).toEqual(["chat:c1"]);
		const finished = play([task("A", "done")], t, later);
		expect(visibleRoots(finished, later)).toHaveLength(1);
		expect(visibleRoots(finished, later + HIDE_AFTER_MS + 1)).toEqual([]);
	});
});

test("the chat card stays active through the launch receipt and parent turn", () => {
	const chat = [...launched, turnEnd].reduce(reduceChat, EMPTY_CHAT);
	expect(chat.cards[0]).toMatchObject({ status: "running" });
	expect(reduceChat(chat, task("A", "done")).cards[0]).toMatchObject({ status: "done" });
});

test("two staggered Codex workers outlive a parent, keep independent clocks and ignore duplicate endings", () => {
	const c = new CodexEventConverter(() => "main");
	let tree = EMPTY_TREE;
	const send = (at: number, method: string, params: object) => {
		for (const event of c.convert(method, params)) tree = applyChatEvent(tree, { ...meta, agent: "codex" }, event, at);
	};
	const spawn = (at: number, id: string) => send(at, "item/completed", { item: { type: "subAgentActivity", id, agentThreadId: id, kind: "started" } });
	spawn(0, "a");
	spawn(4876, "b");
	send(5000, "turn/completed", { threadId: "main", turn: { status: "completed", durationMs: 6100 } });
	expect(tree.nodes["chat:c1"]?.durationMs).toBe(6100);
	const finish = (at: number, threadId: string, durationMs: number) => send(at, "turn/completed", { threadId, turn: { status: "completed", durationMs } });
	finish(77000, "a", 76626);
	expect(tree.nodes["tool:codex:a"]).toMatchObject({ status: "done", durationMs: 76626, endedAt: 77000 });
	expect(tree.nodes["tool:codex:b"]?.status).toBe("running");
	finish(83089, "b", 78211);
	const before = tree;
	finish(99000, "b", 99999);
	expect(tree).toBe(before);
	expect(tree.nodes["tool:codex:b"]).toMatchObject({ status: "done", durationMs: 78211 });
});

test.each(["failed", "interrupted"] as const)("a child %s does not end its parent and a retry gets a clean clock", status => {
	const c = new CodexEventConverter(() => "main");
	const spawn = (id: string) => c.convert("item/completed", { item: { type: "subAgentActivity", kind: "started", id, agentThreadId: "a" } });
	const t = play([...spawn("first"), ...c.convert("turn/completed", { threadId: "a", turn: { status, durationMs: 4321 } })]);
	expect(t.nodes["chat:c1"]?.status).toBe("running");
	expect(t.nodes["tool:codex:a"]?.status).toBe(status === "failed" ? "failed" : "cancelled");
	const retry = play(spawn("retry"), t, 9000).nodes["tool:codex:a"];
	expect(retry).toMatchObject({ status: "running", startedAt: 9000, endedAt: null });
	expect(retry?.durationMs).toBeUndefined();
});

test("Codex child sleep and parallel tool events belong to the child only", () => {
	const c = new CodexEventConverter(() => "main");
	const start = c.convert("item/completed", { item: { type: "subAgentActivity", kind: "started", agentThreadId: "a" } });
	const sleep = { type: "sleep", id: "nap", durationMs: 60000 };
	const command = { type: "commandExecution", id: "cmd", command: "pwd", status: "completed" };
	const emit = (method: string, item: object) => c.convert(method, { threadId: "a", item });
	const t = play([...start, ...emit("item/started", sleep), ...emit("item/started", command)]);
	expect(t.nodes["tool:codex:a"]?.activeTools).toEqual({ "tool:nap": "Sleep", "tool:cmd": "Bash" });
	expect(t.nodes["chat:c1"]?.activeTools).toBeUndefined();
	const sleeping = play(emit("item/completed", command), t, 3000);
	expect(sleeping.nodes["tool:codex:a"]?.activeTools).toEqual({ "tool:nap": "Sleep" });
	const awake = play(emit("item/completed", sleep), sleeping, 60000);
	expect(awake.nodes["tool:codex:a"]).toMatchObject({ activeTools: {}, status: "running" });
});
