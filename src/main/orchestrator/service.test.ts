import { describe, expect, it } from "vitest";
import { Orchestrator, type OrchestratorDeps } from "./service.ts";
import type { ChatSpawned } from "../../shared/orchestrator.ts";

type Timer = { fn: () => void; ms: number; cleared: boolean };

function setup(overrides: Partial<OrchestratorDeps> = {}) {
	const sent: { chatId: string; text: string }[] = [];
	const stopped: string[] = [];
	const closedChats: string[] = [];
	const announced: ChatSpawned[] = [];
	const timers: Timer[] = [];
	let next = 0;
	const deps: OrchestratorDeps = {
		create: (options) => ({ chatId: `chat-${(next += 1)}`, model: options.model ?? "default-model", permission: "default", effort: options.effort ?? "" }),
		send: (chatId, text) => {
			sent.push({ chatId, text });
			return true;
		},
		stop: (chatId) => stopped.push(chatId),
		close: (chatId) => closedChats.push(chatId),
		workspaces: () => [
			{ id: "ws1", name: "TeezMind" },
			{ id: "ws2", name: "teezai" },
		],
		workspaceOf: (chatId) => (chatId === "lead" || chatId === "other-lead" ? "ws1" : undefined),
		providers: async () => [{ id: "claude", ready: true, note: "max", models: [{ id: "opus", label: "Opus 5.5" }] }],
		usage: async () => ({ claudeUsage: null, agyUsage: null }),
		announce: (spawned) => announced.push(spawned),
		newToken: () => `token-${(next += 1)}`,
		setTimer: (fn, ms) => {
			const timer = { fn, ms, cleared: false };
			timers.push(timer);
			return timer;
		},
		clearTimer: (handle) => {
			(handle as Timer).cleared = true;
		},
		...overrides,
	};
	const orchestrator = new Orchestrator(deps);
	const token = orchestrator.newLead();
	orchestrator.bindLead(token, "lead");
	return { orchestrator, token, sent, stopped, closedChats, announced, timers };
}

describe("Orchestrator", () => {
	it("knows a Lead only by a token bound to its chat", () => {
		const { orchestrator, token } = setup();
		expect(orchestrator.leadOf(token)).toBe("lead");
		expect(orchestrator.leadOf("nope")).toBeNull();
		const unbound = orchestrator.newLead();
		expect(orchestrator.leadOf(unbound)).toBeNull();
		orchestrator.closed("lead");
		expect(orchestrator.leadOf(token)).toBeNull();
	});

	it("spawns a worker in the Lead's workspace, announces it and sends the task", async () => {
		const { orchestrator, sent, announced } = setup();
		const result = await orchestrator.spawn("lead", { agent: "codex", task: "Review src/ for bugs", model: "gpt-5" });
		expect(result).toMatchObject({ ok: true, value: { id: "w1", agent: "codex", model: "gpt-5", workspace: "TeezMind", state: "working", title: "Review src/ for bugs" } });
		expect(announced).toEqual([expect.objectContaining({ chatId: "chat-2", workspaceId: "ws1", task: "Review src/ for bugs", permission: "default", leadChatId: "lead" })]);
		expect(sent).toEqual([{ chatId: "chat-2", text: "Review src/ for bugs" }]);
	});

	it("finds a named workspace without minding case, and refuses an unknown one", async () => {
		const { orchestrator } = setup();
		expect(await orchestrator.spawn("lead", { agent: "claude", task: "x", workspace: "TEEZAI" })).toMatchObject({ ok: true, value: { workspace: "teezai" } });
		expect(await orchestrator.spawn("lead", { agent: "claude", task: "x", workspace: "nowhere" })).toMatchObject({ ok: false, status: 404 });
	});

	it("passes on a worker that could not start", async () => {
		const { orchestrator, announced } = setup({ create: () => ({ error: "Codex is not signed in." }) });
		expect(await orchestrator.spawn("lead", { agent: "codex", task: "x" })).toEqual({ ok: false, status: 502, error: "Codex is not signed in." });
		expect(announced).toEqual([]);
	});

	it("caps open workers per Lead; a closed tab frees a place", async () => {
		const { orchestrator } = setup();
		for (let i = 0; i < 6; i += 1) expect((await orchestrator.spawn("lead", { agent: "claude", task: `t${i}` })).ok).toBe(true);
		expect(await orchestrator.spawn("lead", { agent: "claude", task: "one more" })).toMatchObject({ ok: false, status: 429 });
		orchestrator.closed("chat-2");
		expect((await orchestrator.spawn("lead", { agent: "claude", task: "one more" })).ok).toBe(true);
	});

	it("follows a worker's events: reply, approval, error", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "go" });
		orchestrator.event("chat-2", { kind: "text-delta", sessionId: "s", text: "Found 2 bugs." } as never);
		orchestrator.event("chat-2", { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 5, numTurns: 1, costUsd: 0, context: null } as never);
		expect(orchestrator.read("lead", "w1")).toMatchObject({ ok: true, value: { state: "idle", reply: "Found 2 bugs." } });
		orchestrator.event("chat-2", { kind: "mirror-user", text: "and fix them" });
		expect(orchestrator.read("lead", "w1")).toMatchObject({ ok: true, value: { state: "working", reply: "" } });
		orchestrator.event("chat-2", { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: { command: "rm" } } } as never);
		expect(orchestrator.read("lead", "w1")).toMatchObject({ ok: true, value: { state: "waiting", asking: ["Bash"] } });
		orchestrator.event("chat-2", { kind: "mirror-decided", requestId: "r1", decision: "deny" });
		orchestrator.event("chat-2", { kind: "run-error", sessionId: "s", reason: "x", message: "It broke." } as never);
		expect(orchestrator.read("lead", "w1")).toMatchObject({ ok: true, value: { state: "error", error: "It broke." } });
		orchestrator.closed("chat-2");
		expect(orchestrator.read("lead", "w1")).toMatchObject({ ok: true, value: { state: "closed" } });
	});

	it("keeps each Lead to its own workers", async () => {
		const { orchestrator, stopped } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "mine" });
		const other = orchestrator.newLead();
		orchestrator.bindLead(other, "other-lead");
		expect(orchestrator.list("other-lead")).toEqual([]);
		expect(orchestrator.read("other-lead", "w1")).toMatchObject({ ok: false, status: 404 });
		expect(orchestrator.stop("other-lead", "w1")).toMatchObject({ ok: false, status: 404 });
		expect(await orchestrator.message("other-lead", "w1", "hi")).toMatchObject({ ok: false, status: 404 });
		expect(stopped).toEqual([]);
		expect(orchestrator.stop("lead", "w1").ok).toBe(true);
		expect(stopped).toEqual(["chat-2"]);
	});

	it("refuses an AI the user turned off for workers, and says so in status", async () => {
		const { orchestrator, announced } = setup({ allowed: () => ({ claude: false, codex: true, agy: true }) });
		expect(await orchestrator.spawn("lead", { agent: "claude", task: "x" })).toMatchObject({ ok: false, status: 403 });
		expect(announced).toEqual([]);
		expect((await orchestrator.spawn("lead", { agent: "codex", task: "x" })).ok).toBe(true);
		expect((await orchestrator.status("lead")).providers[0]).toMatchObject({ id: "claude", allowed: false });
	});

	it("refuses a follow-up to a closed worker", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "go" });
		orchestrator.closed("chat-2");
		expect(await orchestrator.message("lead", "w1", "more")).toMatchObject({ ok: false, status: 410 });
	});

	it("refuses a follow-up when checkCap reports the plan is over cap", async () => {
		const { orchestrator, sent } = setup({
			checkCap: async (agent) => (agent === "claude" ? "Plan cap exceeded for claude." : null),
		});
		await orchestrator.spawn("lead", { agent: "claude", task: "go" });
		const before = sent.length;
		expect(await orchestrator.message("lead", "w1", "more")).toMatchObject({ ok: false, status: 429, error: "Plan cap exceeded for claude." });
		expect(sent.length).toBe(before);
	});

	it("wait resolves when a busy worker settles, not before", async () => {
		const { orchestrator, timers } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		await orchestrator.spawn("lead", { agent: "codex", task: "b" });
		let resolved: unknown = null;
		const pending = orchestrator.wait("lead", [], 60_000).then((r) => {
			resolved = r;
			return r;
		});
		await Promise.resolve();
		expect(resolved).toBeNull();
		orchestrator.event("chat-3", { kind: "text-delta", sessionId: "s", text: "done b" } as never);
		await Promise.resolve();
		expect(resolved).toBeNull();
		orchestrator.event("chat-3", { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as never);
		const result = await pending;
		expect(result).toMatchObject({ ok: true, value: [{ id: "w1", state: "working" }, { id: "w2", state: "idle", reply: "done b" }] });
		expect(timers[0]?.cleared).toBe(true);
	});

	it("wait returns at once when nothing is busy, and on timeout otherwise", async () => {
		const { orchestrator, timers } = setup();
		expect(await orchestrator.wait("lead", [], 1000)).toEqual({ ok: true, value: [] });
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const pending = orchestrator.wait("lead", ["w1"], 1000);
		expect(timers[0]?.ms).toBe(1000);
		timers[0]?.fn();
		expect(await pending).toMatchObject({ ok: true, value: [{ id: "w1", state: "working" }] });
		expect(await orchestrator.wait("lead", ["w9"], 1000)).toMatchObject({ ok: false, status: 404 });
	});

	it("wait blocks when the only unsettled worker is waiting for approval until its state changes", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		orchestrator.event("chat-2", { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } } as never);
		let resolved: unknown = null;
		const pending = orchestrator.wait("lead", ["w1"], 60_000).then((r) => {
			resolved = r;
			return r;
		});
		await Promise.resolve();
		expect(resolved).toBeNull();
		// User answers approval -> state changes from waiting to working -> wait wakes.
		orchestrator.event("chat-2", { kind: "mirror-decided", requestId: "r1", decision: "allow" });
		const result = await pending;
		expect(result).toMatchObject({ ok: true, value: [{ id: "w1", state: "working" }] });
	});

	it("wait cleans up its timer and waiter when aborted", async () => {
		const { orchestrator, timers } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const ac = new AbortController();
		const pending = orchestrator.wait("lead", ["w1"], 60_000, ac.signal);
		ac.abort();
		expect(await pending).toEqual({ ok: true, value: [] });
		expect(timers[0]?.cleared).toBe(true);
	});

	it("list shows full preview once when settled, compact after, and drops closed workers once reported", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		orchestrator.event("chat-2", { kind: "text-delta", sessionId: "s", text: "big reply" } as never);
		orchestrator.event("chat-2", { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as never);
		// First list: full preview (not compact).
		const first = orchestrator.list("lead");
		expect(first[0]?.compact).toBeUndefined();
		expect(first[0]?.reply).toBe("big reply");
		// Second list without changes: compact one-liner.
		const second = orchestrator.list("lead");
		expect(second[0]?.compact).toBe(true);
		// An agent it started still works: no news from the worker itself.
		orchestrator.event("chat-2", { kind: "agent-run-step", sessionId: "s", runId: "r", step: { type: "says", text: "hi" } });
		expect(orchestrator.list("lead")[0]?.compact).toBe(true);
		// Closed worker reported once, then dropped.
		orchestrator.closed("chat-2");
		expect(orchestrator.list("lead")).toMatchObject([{ id: "w1", state: "closed" }]);
		expect(orchestrator.list("lead")).toEqual([]);
	});

	it("wait ends when the watched worker's tab is closed", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const pending = orchestrator.wait("lead", ["w1"], 60_000);
		orchestrator.closed("chat-2");
		expect(await pending).toMatchObject({ ok: true, value: [{ state: "closed" }] });
	});

	it("status lists AIs, workspaces and the Lead's workers", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const status = await orchestrator.status("lead");
		expect(status).toMatchObject({ leadWorkspace: "TeezMind", workspaces: ["TeezMind", "teezai"], workers: [{ id: "w1" }] });
	});

	it("adopt transfers workers to the new Lead; closing a Lead detaches unadopted workers", async () => {
		const { orchestrator } = setup();
		await orchestrator.spawn("lead", { agent: "claude", task: "a" });
		expect(orchestrator.adopt("lead", "other-lead")).toBe(1);
		expect(orchestrator.list("lead")).toEqual([]);
		expect(orchestrator.list("other-lead")).toMatchObject([{ id: "w1" }]);
		expect(orchestrator.read("other-lead", "w1")).toMatchObject({ ok: true, value: { id: "w1" } });

		// Closing the new Lead detaches its workers so they belong to nobody.
		orchestrator.closed("other-lead");
		expect(orchestrator.list("other-lead")).toEqual([]);
	});

	it("leadOfWorker names a worker's Lead for the phone, following adopt; null for other chats and once the Lead closed", async () => {
		const { orchestrator, announced } = setup();
		expect((await orchestrator.spawn("lead", { agent: "claude", task: "a" })).ok).toBe(true);
		const chatId = announced[0]?.chatId ?? "";
		expect(orchestrator.leadOfWorker(chatId)).toBe("lead");
		expect(orchestrator.leadOfWorker("lead")).toBeNull();
		orchestrator.adopt("lead", "other-lead");
		expect(orchestrator.leadOfWorker(chatId)).toBe("other-lead");
		orchestrator.closed("other-lead");
		expect(orchestrator.leadOfWorker(chatId)).toBeNull();
	});

	it("close closes a worker's tab and frees a slot (unlike stop)", async () => {
		const { orchestrator, closedChats } = setup();
		for (let i = 0; i < 6; i += 1) expect((await orchestrator.spawn("lead", { agent: "claude", task: `t${i}` })).ok).toBe(true);
		const over = await orchestrator.spawn("lead", { agent: "claude", task: "extra" });
		expect(over).toMatchObject({ ok: false, status: 429 });
		if (!over.ok) expect(over.error).toContain("teezos close ID");

		// stop does NOT free a slot
		expect(orchestrator.stop("lead", "w1").ok).toBe(true);
		expect(await orchestrator.spawn("lead", { agent: "claude", task: "still full" })).toMatchObject({ ok: false, status: 429 });

		// close DOES free a slot and calls deps.close
		const closed = orchestrator.close("lead", "w1");
		expect(closed).toMatchObject({ ok: true, value: { id: "w1", state: "closed" } });
		expect(closedChats).toEqual(["chat-2"]);
		expect((await orchestrator.spawn("lead", { agent: "claude", task: "now fits" })).ok).toBe(true);
	});

	it("starts workers on the user's own models only when they are allowed, whatever the Codex setting", async () => {
		const own = [{ id: "api:ollama:q", label: "q", local: true }];
		const { orchestrator, announced } = setup({ allowed: () => ({ claude: true, codex: false, agy: true }), ownModels: () => own });
		expect(await orchestrator.spawn("lead", { agent: "codex", task: "x", model: "api:groq:l" })).toMatchObject({ ok: false, status: 403 });
		expect(await orchestrator.spawn("lead", { agent: "codex", task: "x" })).toMatchObject({ ok: false, status: 403 });
		expect((await orchestrator.spawn("lead", { agent: "codex", task: "x", model: "api:ollama:q" })).ok).toBe(true);
		expect(announced.map((a) => a.model)).toEqual(["api:ollama:q"]);
		expect((await orchestrator.status("lead")).ownModels).toEqual(own);
	});
});
