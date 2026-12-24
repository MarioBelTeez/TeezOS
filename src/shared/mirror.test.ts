import { describe, expect, it } from "vitest";
import { EMPTY_CHAT } from "../renderer/chat/reduce.ts";
import {
	mirrorUsageFrom,
	parseMirrorUsage,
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
	it("keeps a well-formed command id and drops a bad one", () => {
		expect(parseMirrorCommand({ type: "stop", chatId: "abc-1", id: "phone-12345678" })).toEqual({ type: "stop", chatId: "abc-1", id: "phone-12345678" });
		expect(parseMirrorCommand({ type: "stop", chatId: "abc-1", id: "short" })).toEqual({ type: "stop", chatId: "abc-1" });
		expect(parseMirrorCommand({ type: "stop", chatId: "abc-1", id: "has spaces in it" })).toEqual({ type: "stop", chatId: "abc-1" });
		expect(parseMirrorCommand({ type: "bogus", chatId: "abc-1", id: "phone-12345678" })).toBeNull();
	});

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

describe("pictures from the phone", () => {
	const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13));
	const THUMB = `data:image/webp;base64,${btoa("RIFF\x24\x00\x00\x00WEBPVP8 ")}`;

	it("parses a send with pictures, checked like the PC composer's (type from the bytes)", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: " look ", images: [{ mediaType: "image/jpeg", data: PNG }], thumbs: [THUMB] })).toEqual({
			type: "send",
			chatId: "c1",
			text: "look",
			images: [{ mediaType: "image/png", data: PNG }],
			thumbs: [THUMB],
		});
	});

	it("takes pictures without text, and drops thumbnails that do not fit", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: "", images: [{ data: PNG }], thumbs: ["https://x/y.png"] })).toEqual({
			type: "send",
			chatId: "c1",
			text: "",
			images: [{ mediaType: "image/png", data: PNG }],
		});
	});

	it("refuses a send with a bad picture rather than sending half of it", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: "hi", images: [{ data: btoa("<svg xmlns=") }] })).toBeNull();
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: "hi", images: Array.from({ length: 6 }, () => ({ data: PNG })) })).toBeNull();
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: "hi", images: "nope" })).toBeNull();
	});

	it("keeps a text-only send in the shape an old PC knows", () => {
		expect(parseMirrorCommand({ type: "send", chatId: "c1", text: "hi", images: [] })).toEqual({ type: "send", chatId: "c1", text: "hi" });
	});

	it("draws a message's pictures, inline ones only, and a notice from the PC", () => {
		const view = fold([
			{ kind: "mirror-user", text: "", images: [THUMB, "https://evil.example/track.png"] },
			{ kind: "mirror-notice", text: "Codex chats take text only." },
		]);
		expect(view.cards[0]).toMatchObject({ kind: "user", text: "", images: [THUMB] });
		expect(view.cards[1]).toMatchObject({ kind: "notice", text: "Codex chats take text only." });
	});
});

describe("1.1.2: roles, Leads and plan limits over the mirror", () => {
	const chat = { id: "w1", title: "t", agent: "codex", workspace: "W", model: "gpt-5.5-codex", updatedAt: 1, cards: [], running: false, sessionId: "" };

	it("an open chat keeps a valid role and Lead and drops bad ones without refusing the chat", () => {
		expect(parseMirrorUpdate({ type: "open", chat: { ...chat, role: "worker", leadId: "lead-1" } })).toMatchObject({ chat: { role: "worker", leadId: "lead-1" } });
		const odd = parseMirrorUpdate({ type: "open", chat: { ...chat, role: "boss", leadId: "../x" } });
		expect(odd?.type).toBe("open");
		expect(odd?.type === "open" && ("role" in odd.chat || "leadId" in odd.chat)).toBe(false);
		// A chat is never its own Lead.
		const self = parseMirrorUpdate({ type: "open", chat: { ...chat, leadId: "w1" } });
		expect(self?.type === "open" && "leadId" in self.chat).toBe(false);
	});

	it("an info update carries the model, role and Lead", () => {
		expect(parseMirrorUpdate({ type: "info", chatId: "w1", model: "sonnet", role: "worker", leadId: "lead-1" })).toEqual({ type: "info", chatId: "w1", model: "sonnet", role: "worker", leadId: "lead-1" });
		expect(parseMirrorUpdate({ type: "info", chatId: "w1", model: "sonnet", leadId: "w1" })).toEqual({ type: "info", chatId: "w1", model: "sonnet" });
		expect(parseMirrorUpdate({ type: "info", chatId: "w1" })).toBeNull();
	});

	it("the plan limits: all three AIs always, nulls where nothing is reported, the extra windows after", () => {
		const usage = mirrorUsageFrom(
			{ fiveHour: { pct: 12, resetsAt: 5 }, weekly: { pct: 40, resetsAt: 9 }, weeklyOpus: { pct: 33, resetsAt: 9 }, weeklySonnet: null, models: [] },
			null,
			{ fiveHour: null, weekly: { pct: 7, resetsAt: null } },
			100,
		);
		expect(usage.providers.map((p) => [p.id, p.fiveHour?.pct ?? null, p.weekly?.pct ?? null])).toEqual([
			["claude", 12, 40],
			["agy", null, null],
			["codex", null, 7],
		]);
		expect(usage.providers[0]?.extra).toEqual([{ label: "Opus week", window: { pct: 33, resetsAt: 9 } }]);
		// What the PC sends is what the server keeps.
		expect(parseMirrorUpdate({ type: "usage", usage })).toEqual({ type: "usage", usage });
	});

	it("bad usage is dropped or cleaned, never trusted", () => {
		expect(parseMirrorUsage(null)).toBeNull();
		expect(parseMirrorUsage({ at: "now", providers: [] })).toBeNull();
		const cleaned = parseMirrorUsage({ at: 1, providers: [{ id: "claude", name: "Claude", fiveHour: { pct: 250, resetsAt: "x" }, weekly: "full", extra: [{ label: 5 }] }, { id: "skynet", name: "x" }] });
		expect(cleaned).toEqual({ at: 1, providers: [{ id: "claude", name: "Claude", fiveHour: { pct: 100, resetsAt: null }, weekly: null, extra: [] }] });
	});
});
