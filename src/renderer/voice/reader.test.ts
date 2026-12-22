import { describe, expect, test } from "vitest";
import { EMPTY_CHAT, addApproval, addUserMessage, reduceChat, type ChatView } from "../chat/reduce.ts";
import { ReplyReader } from "./reader.ts";

const s = "s1";
const delta = (chat: ChatView, text: string): ChatView => reduceChat(chat, { kind: "text-delta", sessionId: s, text } as never);
const toolStart = (chat: ChatView, id: string, name: string, input: Record<string, unknown> = {}): ChatView =>
	reduceChat(chat, { kind: "tool-start", sessionId: s, toolUseId: id, name, input, parentToolUseId: null } as never);
const idle = (chat: ChatView): ChatView => reduceChat(chat, { kind: "session-state", sessionId: s, state: "idle" } as never);

describe("ReplyReader, stream mode", () => {
	test("speaks sentences as they complete, tool work as a phrase, and only what is new", () => {
		let chat = addUserMessage(EMPTY_CHAT, "old question");
		chat = delta(chat, "An old answer. ");
		const reader = new ReplyReader(chat, "stream");
		chat = delta(chat, "Still old? No, ");
		expect(reader.update(chat).utterances).toEqual(["Still old?"]);
		chat = delta(chat, "new. Now I");
		expect(reader.update(chat).utterances).toEqual(["No, new."]);
		chat = toolStart(chat, "t1", "Edit", { file_path: "a.ts" });
		chat = toolStart(chat, "t2", "Bash", { command: "npm test" });
		// The text cut off by a tool call is finished, so it is spoken.
		expect(reader.update(chat).utterances).toEqual(["Now I."]);
		chat = delta(chat, "All tests pass. ");
		expect(reader.update(chat).utterances).toEqual(["Edited a file and ran a command.", "All tests pass."]);
		chat = idle(chat);
		expect(reader.update(chat).utterances).toEqual([]);
	});

	test("a new message or a stop interrupts", () => {
		let chat = addUserMessage(EMPTY_CHAT, "q");
		const reader = new ReplyReader(chat, "stream");
		chat = addUserMessage(chat, "another");
		expect(reader.update(chat).interrupted).toBe(true);
		chat = reduceChat(chat, { kind: "turn-cancelled", sessionId: s, durationMs: 5 } as never);
		expect(reader.update(chat).interrupted).toBe(true);
	});

	test("reports approvals that start waiting", () => {
		let chat = addUserMessage(EMPTY_CHAT, "q");
		const reader = new ReplyReader(chat, "stream");
		chat = addApproval(chat, { id: "r1", toolName: "Bash", input: { command: "ls" } });
		expect(reader.update(chat).approvals.map((a) => a.requestId)).toEqual(["r1"]);
		expect(reader.update(chat).approvals).toEqual([]);
	});
});

describe("ReplyReader, turn mode", () => {
	test("hands over the whole turn at its end", () => {
		let chat = EMPTY_CHAT;
		const reader = new ReplyReader(chat, "turn");
		chat = addUserMessage(chat, "q");
		reader.update(chat);
		chat = delta(chat, "First part. ");
		chat = toolStart(chat, "t1", "Read");
		chat = delta(chat, "Second part.");
		expect(reader.update(chat).turnDone).toBeNull();
		chat = idle(chat);
		expect(reader.update(chat).turnDone).toEqual({ prose: "First part. Second part.", tools: "Looked at a file." });
	});
});
