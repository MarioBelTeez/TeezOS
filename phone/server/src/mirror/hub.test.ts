import { describe, expect, it, vi } from "vitest";
import type { MirrorCommand, MirrorSnapshot } from "../../../../src/shared/mirror.ts";
import { MirrorHub, type PhoneMirrorEvent } from "./hub.ts";

const snapshot = (id: string, extra: Partial<MirrorSnapshot> = {}): MirrorSnapshot => ({
	id,
	title: `chat ${id}`,
	agent: "claude",
	workspace: "TeezMind",
	model: "opus",
	updatedAt: 1,
	cards: [],
	running: false,
	sessionId: "",
	...extra,
});

function connected(hub: MirrorHub) {
	const sent: MirrorCommand[] = [];
	const close = vi.fn();
	const disconnect = hub.connectPc({ send: (c) => sent.push(c), close });
	return { sent, close, disconnect };
}

describe("MirrorHub", () => {
	it("lists the PC's chats, newest first, with running and waiting", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a", { updatedAt: 1 }), snapshot("b", { updatedAt: 5 })]);
		hub.apply([{ type: "event", chatId: "a", event: { kind: "mirror-user", text: "go" }, title: "go", updatedAt: 9 }]);
		hub.apply([{ type: "event", chatId: "a", event: { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } }, title: "go", updatedAt: 10 }]);
		const list = hub.list();
		expect(list.connected).toBe(false);
		expect(list.chats.map((c) => [c.id, c.running, c.waiting, c.title])).toEqual([
			["a", true, true, "go"],
			["b", false, false, "chat b"],
		]);
	});

	it("a sync drops chats the PC no longer has and tells their watchers", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a"), snapshot("b")]);
		const seen: PhoneMirrorEvent[] = [];
		hub.subscribe("a", (e) => seen.push(e));
		hub.sync([snapshot("b")]);
		expect(hub.has("a")).toBe(false);
		expect(seen).toEqual([{ kind: "mirror-closed" }]);
	});

	it("passes commands only while the PC is connected and the chat exists", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		expect(hub.command({ type: "stop", chatId: "a" })).toBe(false);
		const pc = connected(hub);
		expect(hub.command({ type: "stop", chatId: "a" })).toBe(true);
		expect(hub.command({ type: "stop", chatId: "zzz" })).toBe(false);
		expect(pc.sent).toEqual([{ type: "stop", chatId: "a" }]);
		pc.disconnect();
		expect(hub.connected).toBe(false);
		expect(hub.get("a")).toMatchObject({ id: "a", connected: false });
	});

	it("a second PC connection replaces the first", () => {
		const hub = new MirrorHub();
		const first = connected(hub);
		const second = connected(hub);
		expect(first.close).toHaveBeenCalled();
		first.disconnect(); // the old stream closing must not unplug the new one
		expect(hub.connected).toBe(true);
		second.disconnect();
		expect(hub.connected).toBe(false);
	});

	it("streams events to the phone watching that chat", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		const seen: PhoneMirrorEvent[] = [];
		const off = hub.subscribe("a", (e) => seen.push(e));
		hub.apply([{ type: "event", chatId: "a", event: { kind: "text", sessionId: "", text: "hi" }, title: "t", updatedAt: 2 }]);
		off();
		hub.apply([{ type: "event", chatId: "a", event: { kind: "text", sessionId: "", text: "again" }, title: "t", updatedAt: 3 }]);
		expect(seen).toEqual([{ kind: "text", sessionId: "", text: "hi" }]);
		expect(hub.watching("a")).toBe(false);
	});

	it("drops a malformed event instead of throwing", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		expect(() => hub.apply([{ type: "event", chatId: "a", event: { kind: "tool-end" } as never, title: "t", updatedAt: 2 }])).not.toThrow();
	});

	describe("push", () => {
		const setup = () => {
			const notify = vi.fn();
			const hub = new MirrorHub({ notify });
			hub.sync([snapshot("a", { title: "fix build" })]);
			return { hub, notify };
		};
		const approval = { type: "event" as const, chatId: "a", event: { kind: "mirror-approval" as const, request: { id: "r1", toolName: "Bash", input: {} } }, title: "fix build", updatedAt: 2 };

		it("pings the phone for an approval or a finished turn while the PC is not in use", () => {
			const { hub, notify } = setup();
			hub.setAway(true);
			hub.apply([approval]);
			hub.apply([
				{ type: "event", chatId: "a", event: { kind: "text", sessionId: "s", text: "All green now." }, title: "fix build", updatedAt: 3 },
				{ type: "event", chatId: "a", event: { kind: "turn-end", sessionId: "s", durationMs: 1, costUsd: 0, isError: false } as never, title: "fix build", updatedAt: 4 },
			]);
			expect(notify.mock.calls.map((c) => c[0])).toEqual([
				{ title: "PC · fix build", body: "Wants to run Bash", url: "/pc/a", tag: "pc-a" },
				{ title: "PC · fix build", body: "All green now.", url: "/pc/a", tag: "pc-a" },
			]);
		});

		it("stays quiet while the user is at the PC or already watching on the phone", () => {
			const { hub, notify } = setup();
			hub.apply([approval]);
			hub.setAway(true);
			hub.subscribe("a", () => undefined);
			hub.apply([approval]);
			expect(notify).not.toHaveBeenCalled();
		});
	});
});

describe("MirrorHub pictures", () => {
	it("knows whether the connected PC takes pictures, and which agent runs a chat", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a"), snapshot("c", { agent: "codex" })]);
		expect(hub.acceptsImages).toBe(false);
		expect(hub.list().images).toBe(false);
		const old = connected(hub);
		expect(hub.acceptsImages).toBe(false);
		old.disconnect();
		const disconnect = hub.connectPc({ send: () => undefined, close: () => undefined, images: true });
		expect(hub.acceptsImages).toBe(true);
		expect(hub.list().images).toBe(true);
		expect(hub.get("a")?.images).toBe(true);
		expect(hub.agentOf("c")).toBe("codex");
		expect(hub.agentOf("nope")).toBeNull();
		disconnect();
		expect(hub.acceptsImages).toBe(false);
	});

	it("draws the pictures the PC echoes with a message from the phone", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		hub.apply([{ type: "event", chatId: "a", event: { kind: "mirror-user", text: "", images: ["data:image/webp;base64,UklGRg=="] }, title: "New chat", updatedAt: 2 }]);
		expect(hub.get("a")?.cards.at(-1)).toMatchObject({ kind: "user", text: "", images: ["data:image/webp;base64,UklGRg=="] });
	});
});
