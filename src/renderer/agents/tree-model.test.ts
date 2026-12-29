import { expect, test } from "vitest";
import { EventConverter } from "../../main/claude/events.ts";
import { CLAUDE_CHOICES } from "../../shared/models.ts";
import { EMPTY_CHAT, reduceChat } from "../chat/reduce.ts";
import { agentModelLabel } from "../state/agents.ts";
import { EMPTY_TREE, applyChatEvent, type AgentTree } from "./tree.ts";

const meta = { chatId: "c", title: "Chat", agent: "claude", model: "opus" } as const;

/** Claude's own messages, through the converter and into the tree. */
function run(...messages: readonly object[]): AgentTree {
	const converter = new EventConverter();
	return messages.flatMap((message) => converter.push(message)).reduce((tree, event) => applyChatEvent(tree, meta, event, 1), EMPTY_TREE);
}
const start = (id: string, input: object, parent: string | null = null, model = "claude-opus-5-6") => ({
	type: "assistant", session_id: "s", parent_tool_use_id: parent, message: { model, content: [{ type: "tool_use", id, name: "Agent", input }] },
});
const says = (parent: string, model: string) => ({ type: "assistant", session_id: "s", parent_tool_use_id: parent, message: { model, content: [{ type: "text", text: "On it" }] } });

test("a subagent started without a model is named after its parent's, not left as Subagent", () => {
	const model = run(start("A", { description: "Review" })).nodes["tool:A"]?.model ?? "";
	expect(model).toBe("opus");
	expect(agentModelLabel(model, CLAUDE_CHOICES)).toMatch(/^Opus/);
	expect(run(start("A", { description: "Review", model: "inherit" })).nodes["tool:A"]?.model).toBe("opus");
});

test("its own messages correct the model, whatever the call said", () => {
	const model = run(start("A", { description: "Look" }), says("A", "claude-haiku-5-5")).nodes["tool:A"]?.model ?? "";
	expect(model).toBe("claude-haiku-5-5");
	expect(agentModelLabel(model, CLAUDE_CHOICES)).toBe("Haiku 5.5");
	expect(run(start("A", { model: "sonnet" }), says("A", "<synthetic>")).nodes["tool:A"]?.model).toBe("sonnet");
});

test("a message that only thinks tells the model too, and is no step", () => {
	const thinks = { type: "assistant", session_id: "s", parent_tool_use_id: "A", message: { model: "claude-sonnet-5-6", content: [{ type: "thinking", thinking: "Hm" }] } };
	const tree = run(start("A", { description: "Look" }), thinks);
	expect(tree.nodes["tool:A"]).toMatchObject({ model: "claude-sonnet-5-6", steps: [] });
	expect(run(start("A", {}), { ...thinks, parent_tool_use_id: null }).nodes["tool:A"]?.model).toBe("opus");
	// Nor does its card say anything.
	const events = [start("A", {}), says("A", "claude-sonnet-5-6"), thinks].flatMap((message) => new EventConverter().push(message));
	expect(events.reduce(reduceChat, EMPTY_CHAT).cards).toMatchObject([{ summary: "On it" }]);
});

test("a subagent of a subagent follows the one that started it", () => {
	const tree = run(start("A", {}), says("A", "claude-sonnet-5-6"), start("B", {}, "A", "claude-sonnet-5-6"));
	expect(tree.nodes["tool:B"]).toMatchObject({ parentId: "tool:A" });
	expect(tree.nodes["tool:B"]?.model).toBe("claude-sonnet-5-6");
});
