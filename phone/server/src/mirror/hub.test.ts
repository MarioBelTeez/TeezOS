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
				{ title: "PC · fix build", body: "Wants to run Bash", url: "/pc/a", tag: "pc-a", badge: 1 },
				// The turn ended, which settles its unanswered approval: nothing waits, the badge clears.
				{ title: "PC · fix build", body: "All green now.", url: "/pc/a", tag: "pc-a", badge: 0 },
			]);
		});

		it("pushes an approval that came before the PC counted as away, once, when it goes away", () => {
			const { hub, notify } = setup();
			hub.apply([approval]);
			expect(notify).not.toHaveBeenCalled();
			hub.setAway(true);
			expect(notify.mock.calls.map((c) => c[0])).toEqual([{ title: "PC · fix build", body: "Wants to run Bash", url: "/pc/a", tag: "pc-a", badge: 1 }]);
			// Back at the PC and away again: the same approval is not pushed twice.
			hub.setAway(false);
			hub.setAway(true);
			hub.setAway(true);
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it("does not push again on the flip for an approval already pushed when it came", () => {
			const { hub, notify } = setup();
			hub.setAway(true);
			hub.apply([approval]);
			hub.setAway(false);
			hub.setAway(true);
			expect(notify).toHaveBeenCalledTimes(1);
		});

		it("pushes each waiting chat once on the flip, a question as a question, and skips answered ones and the chat open on the phone", () => {
			const notify = vi.fn();
			const hub = new MirrorHub({ notify });
			hub.sync([snapshot("a", { title: "fix build" }), snapshot("b", { title: "plan" }), snapshot("c", { title: "watched" }), snapshot("d", { title: "done" })]);
			const ask = (chatId: string, id: string, toolName: string) => ({ type: "event" as const, chatId, event: { kind: "mirror-approval" as const, request: { id, toolName, input: {} } }, title: chatId, updatedAt: 2 });
			hub.apply([ask("a", "r1", "Bash"), ask("a", "r2", "Edit"), ask("b", "q1", "AskUserQuestion"), ask("c", "r3", "Bash"), ask("d", "r4", "Bash")]);
			hub.apply([{ type: "event", chatId: "d", event: { kind: "mirror-decided", requestId: "r4", decision: "allow" }, title: "d", updatedAt: 3 }]);
			hub.subscribe("c", () => undefined);
			hub.setAway(true);
			expect(notify.mock.calls.map((c) => [c[0].tag, c[0].body, c[0].badge])).toEqual([
				// a, b and c (watched) wait; d was answered.
				["pc-a", "Wants to run Bash (+1 more)", 3],
				["pc-b", "Has a question for you", 3],
			]);
		});

		it("pushes a waiting approval that arrives in a snapshot while away, but not when the PC comes back in use", () => {
			const notify = vi.fn();
			const hub = new MirrorHub({ notify });
			const waiting = snapshot("a", { title: "fix build", cards: [{ id: "c1", kind: "approval", requestId: "r9", toolName: "Bash", input: {}, decision: "pending" }] });
			hub.sync([waiting], false);
			expect(notify).not.toHaveBeenCalled();
			hub.setAway(true);
			expect(notify).toHaveBeenCalledTimes(1);
			// A reconnect while away does not push the same approval again.
			hub.sync([waiting], true);
			expect(notify).toHaveBeenCalledTimes(1);

			const other = new MirrorHub({ notify: vi.fn() });
			other.setAway(true);
			other.sync([waiting], false);
			expect(other.deps.notify).not.toHaveBeenCalled();
		});

		it("stays quiet while the user is at the PC or already watching on the phone", () => {
			const { hub, notify } = setup();
			hub.apply([approval]);
			expect(notify).not.toHaveBeenCalled();
			hub.subscribe("a", () => undefined);
			hub.setAway(true);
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

describe("MirrorHub delivery", () => {
	const send = (id?: string): MirrorCommand => ({ type: "send", chatId: "a", text: "hi", ...(id ? { id } : {}) });

	it("waits for the PC's acknowledgement", async () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		const sent: MirrorCommand[] = [];
		hub.connectPc({ send: (c) => sent.push(c), close: () => undefined, acks: true });
		const delivery = hub.deliver(send("cmd-00000001"), 1000);
		expect(sent).toEqual([send("cmd-00000001")]);
		hub.ack(["someone-else", "cmd-00000001"]);
		await expect(delivery).resolves.toBe("acked");
	});

	it("comes back unconfirmed after the wait, or when the PC drops first", async () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		const disconnect = hub.connectPc({ send: () => undefined, close: () => undefined, acks: true });
		await expect(hub.deliver(send("cmd-00000002"), 10)).resolves.toBe("unconfirmed");
		const dropped = hub.deliver(send("cmd-00000003"), 5000);
		disconnect();
		await expect(dropped).resolves.toBe("unconfirmed");
	});

	it("sends to an older PC as before, without the id, and says nothing is known", async () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		await expect(hub.deliver(send("cmd-00000004"))).resolves.toBe("offline");
		const sent: MirrorCommand[] = [];
		hub.connectPc({ send: (c) => sent.push(c), close: () => undefined });
		await expect(hub.deliver(send("cmd-00000004"))).resolves.toBe("sent");
		expect(sent).toEqual([send()]);
		await expect(hub.deliver({ type: "stop", chatId: "nope", id: "cmd-00000005" })).resolves.toBe("offline");
	});
});

describe("MirrorHub pushes: urgency and the PC dropping", () => {
	it("wakes the phone for waiting approvals, but not for finished turns", () => {
		const notify = vi.fn();
		const hub = new MirrorHub({ notify });
		hub.sync([snapshot("a")], true);
		hub.apply([{ type: "event", chatId: "a", event: { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } }, title: "t", updatedAt: 2 }]);
		hub.apply([{ type: "event", chatId: "a", event: { kind: "run-error", message: "boom" } as never, title: "t", updatedAt: 3 }]);
		expect(notify.mock.calls[0]?.[1]).toEqual({ urgency: "high", ttl: 21600 });
		expect(notify.mock.calls[1]?.[1]).toBeUndefined();
	});

	it("pushes 'PC went offline' for chats that were running, once the PC stays gone past the grace", () => {
		vi.useFakeTimers();
		try {
			const notify = vi.fn();
			const hub = new MirrorHub({ notify, offlineGraceMs: 1000 });
			hub.sync([snapshot("a", { title: "fix build", running: true }), snapshot("b", { running: false })], true);
			const disconnect = hub.connectPc({ send: () => undefined, close: () => undefined });
			disconnect();
			vi.advanceTimersByTime(999);
			expect(notify).not.toHaveBeenCalled();
			vi.advanceTimersByTime(1);
			expect(notify.mock.calls.map((c) => c[0])).toEqual([{ title: "PC · fix build", body: "PC went offline while this chat was running.", url: "/pc/a", tag: "pc-a", badge: 0 }]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("says nothing when the PC comes back within the grace, or dropped while in use", () => {
		vi.useFakeTimers();
		try {
			const notify = vi.fn();
			const hub = new MirrorHub({ notify, offlineGraceMs: 1000 });
			hub.sync([snapshot("a", { running: true })], true);
			hub.connectPc({ send: () => undefined, close: () => undefined })();
			vi.advanceTimersByTime(500);
			hub.connectPc({ send: () => undefined, close: () => undefined });
			vi.advanceTimersByTime(5000);

			const atPc = new MirrorHub({ notify, offlineGraceMs: 1000 });
			atPc.sync([snapshot("a", { running: true })], false);
			atPc.connectPc({ send: () => undefined, close: () => undefined })();
			vi.advanceTimersByTime(5000);
			expect(notify).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("MirrorHub agents (the phone's Agents tab)", () => {
	const ev = (chatId: string, event: Record<string, unknown>, title = "fix build") => ({ type: "event" as const, chatId, event: event as never, title, updatedAt: 2 });

	it("builds the PC's tree from relayed events: chat root, subagent with its latest step, Antigravity run", () => {
		let now = 1000;
		const hub = new MirrorHub({ now: () => now });
		hub.sync([snapshot("a", { title: "fix build", model: "opus" })]);
		hub.apply([
			ev("a", { kind: "text-delta", sessionId: "s", text: "On it" }),
			ev("a", { kind: "tool-start", toolUseId: "t1", name: "Task", input: { description: "Find the failing test", prompt: "secret prompt" } }),
			ev("a", { kind: "tool-start", toolUseId: "t2", parentToolUseId: "t1", name: "Bash", input: { command: "npm test" } }),
			ev("a", { kind: "tool-start", toolUseId: "t3", name: "Bash", input: { command: 'agy -p "write the docs" --model gemini-4' } }),
			ev("a", { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } }),
		]);
		now = 5000;
		const { nodes, connected } = hub.agents();
		expect(connected).toBe(false);
		expect(nodes.map((n) => [n.id, n.kind, n.depth, n.status, n.chatId])).toEqual([
			["chat:a", "chat", 0, "running", "a"],
			["tool:t1", "subagent", 1, "running", "a"],
			["tool:t3", "antigravity", 1, "running", "a"],
		]);
		expect(nodes[0]).toMatchObject({ title: "fix build", model: "opus", waiting: true, startedAt: 1000 });
		expect(nodes[1]).toMatchObject({ title: "Find the failing test", current: "Bash: npm test", waiting: false });
		expect(nodes[2]).toMatchObject({ title: "write the docs", model: "gemini-4" });
		// Compact: no steps log, and the prompt the subagent was given is nowhere.
		expect(JSON.stringify(nodes)).not.toContain("secret prompt");
		expect(nodes[0]).not.toHaveProperty("steps");
	});

	it("shows a codex exec run under its chat, on Codex, with its latest step and Codex's own figure for how long it took", () => {
		let now = 1000;
		const hub = new MirrorHub({ now: () => now });
		hub.sync([snapshot("a", { model: "opus" })]);
		const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Fix the tests", model: "", state: "running", startedAt: 900, background: false };
		hub.apply([
			ev("a", { kind: "tool-start", toolUseId: "t1", name: "Bash", input: { command: "codex exec x" } }),
			ev("a", run),
			ev("a", { kind: "agent-run-step", sessionId: "s", runId: "r1", step: { type: "tool-start", id: "c1", name: "Bash", input: { command: "npm test" } } }),
		]);
		const codex = () => hub.agents().nodes.find((n) => n.id === "run-agent:r1");
		// No model yet: Codex's default, never the chat's own model.
		expect(codex()).toMatchObject({ kind: "codex", agent: "codex", model: "", depth: 1, parentId: "chat:a", chatId: "a", status: "running", startedAt: 900, current: "Bash: npm test" });
		expect(codex()).not.toHaveProperty("durationMs");
		now = 9000;
		hub.apply([ev("a", { ...run, model: "gpt-6.3-astra", state: "failed", durationMs: 4321 })]);
		expect(codex()).toMatchObject({ model: "gpt-6.3-astra", status: "failed", endedAt: 9000, durationMs: 4321 });
	});

	it("ends a chat's subtree when its turn ends, when it closes, and when a sync shows it stopped", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a"), snapshot("b")]);
		hub.apply([
			ev("a", { kind: "tool-start", toolUseId: "t1", name: "Task", input: { description: "dig" } }),
			ev("b", { kind: "text-delta", sessionId: "s", text: "x" }),
			ev("a", { kind: "run-error", message: "boom" }),
		]);
		expect(hub.agents().nodes.filter((n) => n.chatId === "a").map((n) => n.status)).toEqual(["failed", "failed"]);
		hub.apply([{ type: "closed", chatId: "b" }]);
		expect(hub.agents().nodes.find((n) => n.id === "chat:b")?.status).toBe("cancelled");

		const other = new MirrorHub();
		other.sync([snapshot("c", { running: true })]);
		expect(other.agents().nodes[0]).toMatchObject({ id: "chat:c", status: "running" });
		other.sync([snapshot("c", { running: false })]);
		expect(other.agents().nodes[0]?.status).toBe("done");
	});

	it("nests each Orchestrator worker under its Lead, with role and model; plain chats stay on their own", () => {
		let now = 1000;
		const hub = new MirrorHub({ now: () => now });
		hub.sync([
			snapshot("lead", { title: "ship 1.1.2", model: "opus", role: "lead" }),
			snapshot("w1", { title: "fix tests", agent: "codex", model: "gpt-5.5-codex", role: "worker" }),
			snapshot("plain", { title: "question", model: "sonnet" }),
		]);
		hub.apply([ev("lead", { kind: "session-ready", sessionId: "s", model: "claude-opus-5-6", permissionMode: "auto", toolCount: 1, cwd: "", slashCommands: [] })]);
		hub.apply([ev("lead", { kind: "text-delta", sessionId: "s", text: "plan" })]);
		now = 2000;
		hub.apply([ev("lead", { kind: "tool-start", toolUseId: "t1", name: "Task", input: { description: "read the code" } })]);
		now = 3000;
		hub.apply([ev("w1", { kind: "text-delta", sessionId: "s2", text: "on it" })]);
		now = 4000;
		hub.apply([ev("plain", { kind: "text-delta", sessionId: "s3", text: "hi" })]);
		// The worker learns its Lead just after it opened.
		hub.apply([{ type: "info", chatId: "w1", model: "gpt-5.5-codex", role: "worker", leadId: "lead" }]);

		const { nodes } = hub.agents();
		expect(nodes.map((n) => [n.id, n.depth, n.parentId, n.role ?? null])).toEqual([
			["chat:plain", 0, null, null],
			["chat:lead", 0, null, "lead"],
			["tool:t1", 1, "chat:lead", null],
			["chat:w1", 1, "chat:lead", "worker"],
		]);
		// The session said which Opus the alias runs; a subagent naming no model runs on its parent's.
		expect(nodes.find((n) => n.id === "chat:lead")).toMatchObject({ model: "claude-opus-5-6", agent: "claude" });
		expect(nodes.find((n) => n.id === "tool:t1")).toMatchObject({ model: "claude-opus-5-6", agent: "claude" });
		expect(nodes.find((n) => n.id === "chat:w1")).toMatchObject({ model: "gpt-5.5-codex", agent: "codex", chatId: "w1" });
	});

	it("a worker whose Lead is not in view stands alone; switching a model forgets what the old session said", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("w1", { role: "worker", leadId: "gone" })]);
		hub.apply([ev("w1", { kind: "session-ready", sessionId: "s", model: "claude-opus-5-6", permissionMode: "auto", toolCount: 1, cwd: "", slashCommands: [] })]);
		hub.apply([ev("w1", { kind: "text-delta", sessionId: "s", text: "x" })]);
		expect(hub.agents().nodes).toMatchObject([{ id: "chat:w1", depth: 0, role: "worker", model: "claude-opus-5-6" }]);
		hub.apply([{ type: "info", chatId: "w1", model: "sonnet", role: "worker" }]);
		expect(hub.agents().nodes[0]?.model).toBe("sonnet");
	});

	it("carries the plan limits the PC last sent; null before any", () => {
		const hub = new MirrorHub();
		expect(hub.agents().usage).toBeNull();
		const usage = { at: 5, providers: [{ id: "claude" as const, name: "Claude", fiveHour: { pct: 40, resetsAt: 99 }, weekly: null, extra: [] }] };
		hub.apply([{ type: "usage", usage }]);
		expect(hub.agents().usage).toEqual(usage);
	});

	it("leaves out chats that never worked, and the PC's own notices", () => {
		const hub = new MirrorHub();
		hub.sync([snapshot("a")]);
		hub.apply([ev("a", { kind: "mirror-notice", text: "refused" })]);
		expect(hub.agents().nodes).toEqual([]);
	});
});

