import { describe, expect, test } from "vitest";
import { EventConverter, type UiEvent } from "../../main/claude/events.ts";
import { effortInUse } from "../../shared/effort.ts";
import { EMPTY_CHAT, reduceChat } from "../chat/reduce.ts";
import { treeWants } from "../state/agent-tree.ts";
import { EMPTY_TREE, applyChatEvent, type AgentTree, type ChatMeta } from "./tree.ts";

const meta: ChatMeta = { chatId: "c", title: "Chat", agent: "claude", model: "opus", effort: "high" };
const play = (events: readonly UiEvent[], who: ChatMeta = meta, from: AgentTree = EMPTY_TREE): AgentTree => events.reduce((tree, event) => applyChatEvent(tree, who, event, 1), from);
const call = (id: string, name: string, input: object = {}, parent: string | null = null) => ({
	type: "assistant", session_id: "s", parent_tool_use_id: parent, message: { model: "claude-opus-5-6", content: [{ type: "tool_use", id, name, input }] },
});
const level = (parentToolUseId: string | null, effort: string): UiEvent => ({ kind: "agent-effort", sessionId: "s", parentToolUseId, effort });

describe("the level an agent works at", () => {
	test("a subagent's is told by its own first call, whichever of the two comes first", () => {
		for (const hookFirst of [true, false]) {
			const converter = new EventConverter();
			const started = play(converter.push(call("A", "Agent", { description: "Look" })));
			// Its type may set another level than the chat's: none is better than a wrong one.
			expect(started.nodes["tool:A"]?.effort).toBeUndefined();
			const hook = () => converter.callEffort("a1", "low");
			const message = () => converter.push(call("a1", "Bash", { command: "ls" }, "A"));
			const tree = play(hookFirst ? [...hook(), ...message()] : [...message(), ...hook()], meta, started);
			expect(tree.nodes["tool:A"]?.effort).toBe("low");
			expect(tree.nodes["chat:c"]?.effort).toBe("high");
		}
	});

	test("the same level is told once, until it changes", () => {
		const converter = new EventConverter();
		const at = (id: string, effort: string) => [...converter.push(call(id, "Read")), ...converter.callEffort(id, effort)].filter((event) => event.kind === "agent-effort").length;
		expect([at("1", "high"), at("2", "high"), at("3", "max")]).toEqual([1, 0, 1]);
	});

	test("the call that starts it can name it", () => {
		expect(play(new EventConverter().push(call("A", "Agent", { effort: "xhigh" }))).nodes["tool:A"]?.effort).toBe("xhigh");
	});

	test("the chat's follows a change while it works, and starts nothing in an idle chat", () => {
		expect(play([level(null, "low")])).toBe(EMPTY_TREE);
		const working = play([{ kind: "text-delta", sessionId: "s", text: "Hi" }]);
		expect(play([level(null, "max")], meta, working).nodes["chat:c"]).toMatchObject({ effort: "max", status: "running" });
		expect(play([level(null, "")], meta, working).nodes["chat:c"]?.effort).toBeUndefined();
		expect(play([level(null, "high"), level("gone", "low")], meta, working)).toBe(working);
		expect(treeWants("c", level(null, "max"))).toBe(true);
	});

	test("Antigravity's comes from its command or its model, Codex's from its log", () => {
		const agy = (command: string) => play(new EventConverter().push(call("G", "Bash", { command }))).nodes["tool:G"]?.effort;
		expect(agy('agy -p "x" --model gemini-3.1-pro-high')).toBe("high");
		expect(agy('agy -p "x" --effort low')).toBe("low");
		expect(agy('agy -p "x"')).toBeUndefined();
		expect(agy('agy -p "Explain --effort low to me" --effort high')).toBe("high");
		expect(agy("agy -p 'Show --model gemini-3.1-pro-low' && other --effort max")).toBeUndefined();
		expect(agy('agy -p "x" --model "gemini-3.1-pro-high"')).toBe("high");
		expect(agy('agy -p "x" & other --effort max')).toBeUndefined();
		expect(agy('agy -p "x" 2>&1 --effort low')).toBe("low");
		const run = (effort?: string): UiEvent => ({ kind: "agent-run", sessionId: "s", runId: "r", agent: "codex", parentToolUseId: null, title: "T", model: "gpt-6.3-astra", state: "running", startedAt: 1, background: false, ...(effort ? { effort } : {}) });
		const started = play([{ kind: "text-delta", sessionId: "s", text: "Hi" }, run()]);
		expect(started.nodes["run-agent:r"]?.effort).toBeUndefined();
		expect(play([run("xhigh")], meta, started).nodes["run-agent:r"]?.effort).toBe("xhigh");
	});

	test("an Antigravity subagent has the chat's, unless its model names one", () => {
		const who: ChatMeta = { chatId: "c", title: "Chat", agent: "agy", model: "gemini-3.8-flash", effort: "medium" };
		const start = (input: Record<string, unknown>): UiEvent => ({ kind: "tool-start", sessionId: "s", toolUseId: "S", name: "invoke_subagent", input, parentToolUseId: null });
		expect(play([start({})], who).nodes["tool:S"]?.effort).toBe("medium");
		expect(play([start({ Model: "gemini-3.1-pro-high" })], who).nodes["tool:S"]?.effort).toBe("high");
		expect(play([start({ Model: "gemini-other" })], who).nodes["tool:S"]?.effort).toBeUndefined();
	});

	test("a chat shows what its agent reports over what was picked", () => {
		const reported = (events: readonly UiEvent[]) => events.reduce(reduceChat, EMPTY_CHAT).reportedEffort;
		expect(reported([level("A", "low")])).toBeNull();
		const chat = { agent: "claude", model: "", effort: "" } as const;
		expect(effortInUse({ ...chat, reportedEffort: reported([level(null, "high")]) })).toBe("high");
		expect(effortInUse({ ...chat, effort: "max", reportedEffort: "" })).toBe("");
		expect(effortInUse({ ...chat, effort: "max", reportedEffort: null })).toBe("max");
		expect(effortInUse({ agent: "agy", model: "gemini-3.1-pro-low", effort: "high" })).toBe("low");
		expect(effortInUse({ agent: "codex", model: "gpt-6.3-astra", effort: "medium" })).toBe("medium");
	});
});
