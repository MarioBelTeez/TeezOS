import { describe, expect, test } from "vitest";
import { CodexEventConverter } from "../../main/codex/events.ts";
import { EMPTY_CHAT, reduceChat, type ChatView } from "./reduce.ts";

/** Codex's notifications through the converter and into the chat, as the app does it. */
function replies(notifications: readonly (readonly [string, Record<string, unknown>])[]): string[] {
	const converter = new CodexEventConverter(() => "thread-1", () => 0);
	let chat: ChatView = EMPTY_CHAT;
	for (const [method, params] of notifications) {
		for (const event of converter.convert(method, params)) chat = reduceChat(chat, event);
	}
	return chat.cards.flatMap((card) => (card.kind === "assistant" ? [card.text] : []));
}

const delta = (itemId: string, text: string) => ["item/agentMessage/delta", { itemId, delta: text }] as const;
const done = (id: string, text: string) => ["item/completed", { item: { id, type: "agentMessage", text } }] as const;

describe("a Codex reply in the chat", () => {
	test("a streamed reply shows once", () => {
		expect(replies([["turn/started", {}], delta("m1", "Running in "), delta("m1", "TeezOS."), done("m1", "Running in TeezOS.")])).toEqual([
			"Running in TeezOS.",
		]);
	});

	test("a reply that never streamed still shows", () => {
		expect(replies([["turn/started", {}], done("m1", "Hello.")])).toEqual(["Hello."]);
	});

	test("two messages in one turn do not run together", () => {
		const text = replies([["turn/started", {}], delta("m1", "Looking."), done("m1", "Looking."), delta("m2", "Done."), done("m2", "Done.")]).join("|");
		expect(text).toBe("Looking.\n\nDone.");
	});
});
