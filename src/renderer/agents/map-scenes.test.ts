import { describe, expect, test } from "vitest";
import { MAX_FINISHED_SHOWN, buildScenes, type MapAgent } from "./map-scenes.ts";
import { EMPTY_TREE, HIDE_AFTER_MS, applyChatEvent, type AgentTree } from "./tree.ts";

const chat = (chatId: string, title = chatId) => ({ chatId, title, agent: "claude" as const, model: "opus" });
const start = (toolUseId: string, name: string, input: Record<string, unknown> = {}, parentToolUseId: string | null = null) =>
	({ kind: "tool-start", sessionId: "s", toolUseId, name, input, parentToolUseId }) as const;
const end = (toolUseId: string, isError = false) => ({ kind: "tool-end", sessionId: "s", toolUseId, isError, content: "", parentToolUseId: null }) as const;
const delta = { kind: "text-delta", sessionId: "s", text: "hi" } as const;
const turnEnd = { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as const;

/** Chats that each started working at 1, 2, 3, … */
const chats = (...ids: string[]): AgentTree => ids.reduce((tree, id, index) => applyChatEvent(tree, chat(id), delta, index + 1), EMPTY_TREE);
const shape = (agents: readonly MapAgent[]): unknown[] => agents.map((a) => (a.children.length > 0 ? [a.node.id, shape(a.children)] : a.node.id));

describe("buildScenes", () => {
	test("a chat with no agents is a scene of its own", () => {
		expect(buildScenes(chats("a"), {}, 5)).toMatchObject([{ root: { id: "chat:a" }, agents: [], hidden: 0 }]);
		expect(buildScenes(EMPTY_TREE, {}, 5)).toEqual([]);
	});
	test("subagents nest under whoever started them, in the order they started", () => {
		let t = applyChatEvent(EMPTY_TREE, chat("a"), start("A", "Agent"), 1);
		t = applyChatEvent(t, chat("a"), start("B", "Agent"), 2);
		t = applyChatEvent(t, chat("a"), start("A1", "Agent", {}, "A"), 3);
		expect(shape(buildScenes(t, {}, 5)[0]?.agents ?? [])).toEqual([["tool:A", ["tool:A1"]], "tool:B"]);
	});
	test("an orchestrator's workers join its scene, between its own subagents, and bring theirs", () => {
		let t = applyChatEvent(EMPTY_TREE, chat("lead"), start("S1", "Agent"), 1);
		t = applyChatEvent(t, chat("w", "TeezAI › Write the docs"), start("W1", "Agent"), 2);
		t = applyChatEvent(t, chat("lead"), start("S2", "Agent"), 3);
		t = applyChatEvent(t, chat("other"), delta, 4);
		const scenes = buildScenes(t, { "chat:w": "chat:lead" }, 5);
		expect(scenes.map((s) => s.root.id)).toEqual(["chat:other", "chat:lead"]);
		expect(shape(scenes[1]?.agents ?? [])).toEqual(["tool:S1", ["chat:w", ["tool:W1"]], "tool:S2"]);
		expect(scenes[1]?.agents[1]?.title).toBe("Write the docs");
	});
	test("the tree is not touched, and an unlinked worker keeps its full title on its own", () => {
		const t = applyChatEvent(chats("lead"), chat("w", "TeezAI › Docs"), delta, 2);
		const before = JSON.stringify(t);
		buildScenes(t, { "chat:w": "chat:lead" }, 5);
		expect(JSON.stringify(t)).toBe(before);
		expect(buildScenes(t, {}, 5).map((s) => s.root.title)).toEqual(["TeezAI › Docs", "lead"]);
	});
	test("a worker whose orchestrator is not in the tree stands on its own", () => {
		expect(buildScenes(chats("w"), { "chat:w": "chat:gone" }, 5).map((s) => s.root.id)).toEqual(["chat:w"]);
	});
	test("chains of orchestrators end in one scene; a loop does not hang or lose anyone", () => {
		const t = chats("a", "b", "c");
		expect(shape(buildScenes(t, { "chat:c": "chat:b", "chat:b": "chat:a" }, 5)[0]?.agents ?? [])).toEqual([["chat:b", ["chat:c"]]]);
		const loop = buildScenes(t, { "chat:a": "chat:b", "chat:b": "chat:a" }, 5);
		expect(loop.map((s) => s.root.id).sort()).toEqual(["chat:a", "chat:b", "chat:c"]);
		expect(buildScenes(t, { "chat:a": "chat:a" }, 5)).toHaveLength(3);
	});
	test("an orchestrator idle for longer than the tree shows it stays while a worker works", () => {
		let t = applyChatEvent(chats("lead", "w"), chat("lead"), turnEnd, 3);
		const later = HIDE_AFTER_MS + 100;
		expect(buildScenes(t, { "chat:w": "chat:lead" }, later).map((s) => s.root.id)).toEqual(["chat:lead"]);
		t = applyChatEvent(t, chat("w"), turnEnd, 4);
		expect(buildScenes(t, { "chat:w": "chat:lead" }, later)).toEqual([]);
	});
	test("a failed agent stays until the turn it failed in is over, and does not come back with the next one", () => {
		let t = applyChatEvent(EMPTY_TREE, chat("a"), start("ok", "Agent"), 1);
		t = applyChatEvent(t, chat("a"), start("bad", "Agent"), 2);
		t = applyChatEvent(t, chat("a"), end("ok"), 3);
		t = applyChatEvent(t, chat("a"), end("bad", true), 4);
		expect(shape(buildScenes(t, {}, 60_000)[0]?.agents ?? [])).toEqual(["tool:bad"]);
		t = applyChatEvent(t, chat("a"), turnEnd, 60_000);
		expect(buildScenes(t, {}, 70_000)).toEqual([]);
		t = applyChatEvent(t, chat("a"), delta, 80_000);
		expect(shape(buildScenes(t, {}, 80_001)[0]?.agents ?? [])).toEqual([]);
	});
	test("only the newest finished agents are drawn, but never one with something running under it", () => {
		let t = applyChatEvent(EMPTY_TREE, chat("a"), start("old", "Agent"), 1);
		t = applyChatEvent(t, chat("a"), start("deep", "Agent", {}, "old"), 2);
		for (let i = 0; i < MAX_FINISHED_SHOWN + 3; i += 1) {
			t = applyChatEvent(t, chat("a"), start(`f${i}`, "Agent"), 10 + i);
			t = applyChatEvent(t, chat("a"), end(`f${i}`), 100 + i);
		}
		const [scene] = buildScenes(t, {}, 200);
		expect(scene?.hidden).toBe(3);
		expect(shape(scene?.agents ?? [])).toEqual([["tool:old", ["tool:deep"]], ...Array.from({ length: MAX_FINISHED_SHOWN }, (_, i) => `tool:f${i + 3}`)]);
	});
	test("a finished agent left out takes its own finished ones along, and all are counted", () => {
		let t = applyChatEvent(EMPTY_TREE, chat("a"), start("p", "Agent"), 1);
		t = applyChatEvent(t, chat("a"), start("k", "Agent", {}, "p"), 2);
		t = applyChatEvent(t, chat("a"), end("p"), 3);
		for (let i = 0; i < MAX_FINISHED_SHOWN; i += 1) {
			t = applyChatEvent(t, chat("a"), start(`f${i}`, "Agent"), 10 + i);
			t = applyChatEvent(t, chat("a"), end(`f${i}`), 100 + i);
		}
		const [scene] = buildScenes(t, {}, 200);
		expect(scene?.agents).toHaveLength(MAX_FINISHED_SHOWN);
		expect(scene?.hidden).toBe(2);
	});
});

test("the last worker exits the map without deleting its record", () => {
	let t = applyChatEvent(chats("a"), chat("a"), start("A", "Agent"), 2);
	t = applyChatEvent(t, chat("a"), end("A"), 3);
	expect(buildScenes(t, {}, 500)[0]?.agents).toHaveLength(1);
	expect(buildScenes(t, {}, 5000)[0]?.agents).toHaveLength(0);
	expect(t.nodes["tool:A"]?.endedAt).toBe(3);
	expect(buildScenes(applyChatEvent(t, chat("a"), turnEnd, 5001), {}, 10000)).toEqual([]);
});
