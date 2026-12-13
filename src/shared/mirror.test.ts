import { describe, expect, it } from "vitest";
import { EMPTY_CHAT } from "../renderer/chat/reduce.ts";
import {
	foldMirror,
	isWaiting,
	MIRROR_MAX_CARDS,
	mirrorTitle,
	parseMirrorCommand,
	parseMirrorUpdate,
	viewFromCards,
	type MirrorEvent,
} from "./mirror.ts";

const fold = (events: readonly MirrorEvent[]) => events.reduce(foldMirror, EMPTY_CHAT);

describe("foldMirror", () => {
	it("draws a PC chat the way the window does", () => {
		const view = fold([
			{ kind: "mirror-user", text: "fix the build" },
			{ kind: "text-delta", sessionId: "s1", text: "On it" },
			{ kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: { command: "npm test" } } },
		]);
		expect(view.cards.map((c) => c.kind)).toEqual(["user", "assistant", "approval"]);
		expect(view.running).toBe(true);
		expect(isWaiting(view.cards)).toBe(true);
	});

	it("settles an approval answered anywhere", () => {
		const view = fold([
			{ kind: "mirror-user", text: "go" },
			{ kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } },
			{ kind: "mirror-decided", requestId: "r1", decision: "allow" },
		]);
		expect(isWaiting(view.cards)).toBe(false);
		expect(view.cards.at(-1)).toMatchObject({ kind: "approval", decision: "allow" });
	});

	it("keeps only the newest cards of a long chat", () => {
		const events: MirrorEvent[] = Array.from({ length: MIRROR_MAX_CARDS + 25 }, (_, i) => ({ kind: "mirror-user", text: `m${i}` }));
		const view = fold(events);
		expect(view.cards).toHaveLength(MIRROR_MAX_CARDS);
		expect(view.cards.at(-1)).toMatchObject({ text: `m${MIRROR_MAX_CARDS + 24}` });
	});
});

describe("viewFromCards", () => {
	it("carries on numbering after the snapshot and keeps a streaming reply growing", () => {
		const view = viewFromCards(
			[
				{ id: "c1", kind: "user", text: "hi" },
				{ id: "c7", kind: "assistant", text: "Hel" },
			],
			true,
			"s1",
		);
		expect(view.nextId).toBe(8);
		expect(view.streamingId).toBe("c7");
		const next = foldMirror(view, { kind: "text-delta", sessionId: "s1", text: "lo" });
		expect(next.cards.at(-1)).toMatchObject({ id: "c7", text: "Hello" });
	});
});

describe("mirrorTitle", () => {
	it("names a chat by its first message", () => {
		expect(mirrorTitle("  fix\n the   build  ")).toBe("fix the build");
		expect(mirrorTitle("")).toBe("New chat");
		expect(mirrorTitle("x".repeat(100))).toHaveLength(60);
	});
});

describe("parseMirrorCommand", () => {
	it("accepts the three commands", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "abc-1", text: " hi " })).toEqual({ type: "send", chatId: "abc-1", text: "hi" });
		expect(parseMirrorCommand({ type: "stop", chatId: "abc-1" })).toEqual({ type: "stop", chatId: "abc-1" });
		expect(parseMirrorCommand({ type: "approve", chatId: "abc-1", requestId: "r1", decision: "deny" })).toEqual({ type: "approve", chatId: "abc-1", requestId: "r1", decision: "deny" });
		expect(parseMirrorCommand({ type: "approve", chatId: "abc-1", requestId: "r1", decision: "allow", updatedInput: { answers: { a: "b" } } })).toMatchObject({ updatedInput: { answers: { a: "b" } } });
	});

	it("refuses anything else", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "abc-1", text: "   " })).toBeNull();
		expect(parseMirrorCommand({ type: "send", chatId: "../x", text: "hi" })).toBeNull();
		expect(parseMirrorCommand({ type: "approve", chatId: "abc-1", requestId: "r1", decision: "maybe" })).toBeNull();
		expect(parseMirrorCommand({ type: "set-permission", chatId: "abc-1", mode: "bypass" })).toBeNull();
		expect(parseMirrorCommand("send")).toBeNull();
	});
});

describe("parseMirrorUpdate", () => {
	const chat = { id: "c-1", title: "t", agent: "claude", workspace: "TeezMind", model: "opus", updatedAt: 1, cards: [{ id: "c1", kind: "user", text: "hi" }], running: false, sessionId: "" };

	it("accepts an open, an event and a close", () => {
		expect(parseMirrorUpdate({ type: "open", chat })).toMatchObject({ type: "open", chat: { id: "c-1", agent: "claude" } });
		expect(parseMirrorUpdate({ type: "event", chatId: "c-1", event: { kind: "text", sessionId: "", text: "x" }, title: "t", updatedAt: 2 })).toMatchObject({ type: "event" });
		expect(parseMirrorUpdate({ type: "closed", chatId: "c-1" })).toEqual({ type: "closed", chatId: "c-1" });
	});

	it("refuses broken shapes", () => {
		expect(parseMirrorUpdate({ type: "open", chat: { ...chat, agent: "gpt" } })).toBeNull();
		expect(parseMirrorUpdate({ type: "open", chat: { ...chat, cards: [{ kind: "user" }] } })).toBeNull();
		expect(parseMirrorUpdate({ type: "event", chatId: "c-1", event: {}, title: "t", updatedAt: 2 })).toBeNull();
		expect(parseMirrorUpdate({ type: "closed" })).toBeNull();
	});
});
