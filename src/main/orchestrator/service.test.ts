import { describe, expect, it } from "vitest";
import { Orchestrator, type OrchestratorDeps } from "./service.ts";
import type { ChatSpawned } from "../../shared/orchestrator.ts";

type Timer = { fn: () => void; ms: number; cleared: boolean };

function setup(overrides: Partial<OrchestratorDeps> = {}) {
	const sent: { chatId: string; text: string }[] = [];
	const stopped: string[] = [];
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
	return { orchestrator, token, sent, stopped, announced, timers };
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

	it("spawns a worker in the Lead's workspace, announces it and sends the task", () => {
		const { orchestrator, sent, announced } = setup();
		const result = orchestrator.spawn("lead", { agent: "codex", task: "Review src/ for bugs", model: "gpt-5" });
		expect(result).toMatchObject({ ok: true, value: { id: "w1", agent: "codex", model: "gpt-5", workspace: "TeezMind", state: "working", title: "Review src/ for bugs" } });
		expect(announced).toEqual([expect.objectContaining({ chatId: "chat-2", workspaceId: "ws1", task: "Review src/ for bugs", permission: "default" })]);
		expect(sent).toEqual([{ chatId: "chat-2", text: "Review src/ for bugs" }]);
	});

	it("finds a named workspace without minding case, and refuses an unknown one", () => {
		const { orchestrator } = setup();
		expect(orchestrator.spawn("lead", { agent: "claude", task: "x", workspace: "TEEZAI" })).toMatchObject({ ok: true, value: { workspace: "teezai" } });
		expect(orchestrator.spawn("lead", { agent: "claude", task: "x", workspace: "nowhere" })).toMatchObject({ ok: false, status: 404 });
	});

	it("passes on a worker that could not start", () => {
		const { orchestrator, announced } = setup({ create: () => ({ error: "Codex is not signed in." }) });
		expect(orchestrator.spawn("lead", { agent: "codex", task: "x" })).toEqual({ ok: false, status: 502, error: "Codex is not signed in." });
		expect(announced).toEqual([]);
	});

	it("caps open workers per Lead; a closed tab frees a place", () => {
		const { orchestrator } = setup();
		for (let i = 0; i < 6; i += 1) expect(orchestrator.spawn("lead", { agent: "claude", task: `t${i}` }).ok).toBe(true);
		expect(orchestrator.spawn("lead", { agent: "claude", task: "one more" })).toMatchObject({ ok: false, status: 429 });
		orchestrator.closed("chat-2");
		expect(orchestrator.spawn("lead", { agent: "claude", task: "one more" }).ok).toBe(true);
	});

	it("follows a worker's events: reply, approval, error", () => {
		const { orchestrator } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "go" });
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

	it("keeps each Lead to its own workers", () => {
		const { orchestrator, stopped } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "mine" });
		const other = orchestrator.newLead();
		orchestrator.bindLead(other, "other-lead");
		expect(orchestrator.list("other-lead")).toEqual([]);
		expect(orchestrator.read("other-lead", "w1")).toMatchObject({ ok: false, status: 404 });
		expect(orchestrator.stop("other-lead", "w1")).toMatchObject({ ok: false, status: 404 });
		expect(orchestrator.message("other-lead", "w1", "hi")).toMatchObject({ ok: false, status: 404 });
		expect(stopped).toEqual([]);
		expect(orchestrator.stop("lead", "w1").ok).toBe(true);
		expect(stopped).toEqual(["chat-2"]);
	});

	it("refuses an AI the user turned off for workers, and says so in status", async () => {
		const { orchestrator, announced } = setup({ allowed: () => ({ claude: false, codex: true, agy: true }) });
		expect(orchestrator.spawn("lead", { agent: "claude", task: "x" })).toMatchObject({ ok: false, status: 403 });
		expect(announced).toEqual([]);
		expect(orchestrator.spawn("lead", { agent: "codex", task: "x" }).ok).toBe(true);
		expect((await orchestrator.status("lead")).providers[0]).toMatchObject({ id: "claude", allowed: false });
	});

	it("refuses a follow-up to a closed worker", () => {
		const { orchestrator } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "go" });
		orchestrator.closed("chat-2");
		expect(orchestrator.message("lead", "w1", "more")).toMatchObject({ ok: false, status: 410 });
	});

	it("wait resolves when a busy worker settles, not before", async () => {
		const { orchestrator, timers } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "a" });
		orchestrator.spawn("lead", { agent: "codex", task: "b" });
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
		orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const pending = orchestrator.wait("lead", ["w1"], 1000);
		expect(timers[0]?.ms).toBe(1000);
		timers[0]?.fn();
		expect(await pending).toMatchObject({ ok: true, value: [{ id: "w1", state: "working" }] });
		expect(await orchestrator.wait("lead", ["w9"], 1000)).toMatchObject({ ok: false, status: 404 });
	});

	it("wait ends when the watched worker's tab is closed", async () => {
		const { orchestrator } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const pending = orchestrator.wait("lead", ["w1"], 60_000);
		orchestrator.closed("chat-2");
		expect(await pending).toMatchObject({ ok: true, value: [{ state: "closed" }] });
	});

	it("status lists AIs, workspaces and the Lead's workers", async () => {
		const { orchestrator } = setup();
		orchestrator.spawn("lead", { agent: "claude", task: "a" });
		const status = await orchestrator.status("lead");
		expect(status).toMatchObject({ leadWorkspace: "TeezMind", workspaces: ["TeezMind", "teezai"], workers: [{ id: "w1" }] });
	});
});
