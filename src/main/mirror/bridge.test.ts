import { describe, expect, it } from "vitest";
import type { AgentRunStep } from "../claude/events.ts";
import type { MirrorCommand, MirrorUpdate } from "../../shared/mirror.ts";
import { MirrorBridge } from "./bridge.ts";

const meta = (model = "opus") => ({ agent: "claude" as const, workspace: "TeezMind", model: () => model });

describe("MirrorBridge", () => {
	it("follows a chat from open to close and reports each change", () => {
		let now = 100;
		const bridge = new MirrorBridge(() => now);
		const updates: MirrorUpdate[] = [];
		bridge.onUpdate((u) => updates.push(u));
		bridge.opened("c1", meta());
		now = 200;
		bridge.event("c1", { kind: "mirror-user", text: "fix the build" });
		expect(bridge.anyRunning()).toBe(true);
		expect(bridge.snapshots()).toMatchObject([{ id: "c1", title: "fix the build", model: "opus", updatedAt: 200, running: true }]);
		bridge.closed("c1");
		expect(updates.map((u) => u.type)).toEqual(["open", "event", "closed"]);
		expect(bridge.snapshots()).toEqual([]);
	});

	it("sends a worker's Lead and role with the chat, and an info update when they or the model change", () => {
		const bridge = new MirrorBridge(() => 1);
		const updates: MirrorUpdate[] = [];
		bridge.onUpdate((u) => updates.push(u));
		let lead: string | null = null;
		let model = "opus";
		bridge.opened("w1", { agent: "claude", workspace: "TeezMind", model: () => model, links: () => ({ role: "worker", leadId: lead }) });
		expect(updates[0]).toMatchObject({ type: "open", chat: { id: "w1", role: "worker", model: "opus" } });
		expect(updates[0]?.type === "open" && "leadId" in updates[0].chat).toBe(false);

		// The Orchestrator registers the worker just after it opened.
		lead = "lead-1";
		bridge.refresh("w1");
		expect(updates.at(-1)).toEqual({ type: "info", chatId: "w1", model: "opus", role: "worker", leadId: "lead-1" });

		// Nothing changed: nothing sent.
		bridge.refresh("w1");
		bridge.event("w1", { kind: "mirror-user", text: "go" });
		expect(updates.map((u) => u.type)).toEqual(["open", "info", "event"]);

		// A model switch is noticed on the next event, before it.
		model = "sonnet";
		bridge.event("w1", { kind: "mirror-notice", text: "switched" });
		expect(updates.slice(-2).map((u) => u.type)).toEqual(["info", "event"]);
		expect(updates.at(-2)).toMatchObject({ model: "sonnet", leadId: "lead-1" });
		expect(bridge.snapshots()[0]).toMatchObject({ model: "sonnet", role: "worker", leadId: "lead-1" });
	});

	it("a plain chat carries no role or Lead", () => {
		const bridge = new MirrorBridge();
		bridge.opened("c1", meta());
		const [chat] = bridge.snapshots();
		expect(chat && "role" in chat).toBe(false);
		expect(chat && "leadId" in chat).toBe(false);
	});

	it("reads the plan limits from the source the chat IPC sets; null without one or when it fails", async () => {
		const bridge = new MirrorBridge();
		expect(await bridge.readUsage()).toBeNull();
		const usage = { at: 5, providers: [] };
		bridge.setUsageSource(async () => usage);
		expect(await bridge.readUsage()).toBe(usage);
		bridge.setUsageSource(() => Promise.reject(new Error("offline")));
		expect(await bridge.readUsage()).toBeNull();
	});

	it("ignores events for chats it never saw", () => {
		const bridge = new MirrorBridge();
		const updates: MirrorUpdate[] = [];
		bridge.onUpdate((u) => updates.push(u));
		bridge.event("nope", { kind: "mirror-user", text: "x" });
		expect(updates).toEqual([]);
	});

	it("keeps how each agent run stands, without making its chat look newer", () => {
		let now = 1;
		const bridge = new MirrorBridge(() => now);
		bridge.opened("c1", meta());
		const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "gpt-6.3-astra", state: "running", startedAt: 1, background: true } as const;
		now = 5;
		bridge.event("c1", run);
		bridge.event("c1", { kind: "agent-run-step", sessionId: "s", runId: "r1", step: { type: "says", text: "hi" } });
		expect(bridge.snapshots()[0]?.updatedAt).toBe(1);
		const says = { event: { kind: "agent-run-step", step: { text: "hi" } } };
		expect(bridge.agentRuns()).toMatchObject([{ type: "event", chatId: "c1", event: run }, says]);
		bridge.event("c1", { ...run, state: "done", durationMs: 9 });
		expect(bridge.agentRuns()).toMatchObject([{ event: { state: "done", durationMs: 9 } }, says]);
		now += 60 * 60_000;
		expect(bridge.agentRuns()).toHaveLength(2);
	});

	it("tells what each run did last again, short, with its end once that is over", () => {
		const bridge = new MirrorBridge(() => 1);
		bridge.opened("c1", meta());
		bridge.event("c1", { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "", state: "running", startedAt: 1, background: true });
		const step = (value: AgentRunStep, at: number): void => bridge.event("c1", { kind: "agent-run-step", sessionId: "s", runId: "r1", step: value, at });
		const told = () => bridge.agentRuns().flatMap((update) => (update.type === "event" && update.event.kind === "agent-run-step" ? [[update.event.step, update.event.at]] : []));
		step({ type: "says", text: "Reading" }, 2);
		step({ type: "tool-start", id: "t", name: "Edit", input: { file_path: "a.ts", diff: "x".repeat(9000) } }, 3);
		expect(told()).toEqual([[{ type: "tool-start", id: "t", name: "Edit", input: { file_path: "a.ts", diff: "x".repeat(500) } }, 3]]);
		step({ type: "tool-end", id: "another", isError: false }, 4);
		expect(told()).toHaveLength(1);
		step({ type: "tool-end", id: "t", isError: false }, 5);
		expect(told()[1]).toEqual([{ type: "tool-end", id: "t", isError: false }, 5]);
		step({ type: "says", text: "Tests passed" }, 6);
		expect(told()).toEqual([[{ type: "says", text: "Tests passed" }, 6]]);
		expect(bridge.agentRuns()[1]).toMatchObject({ event: { again: true } });
		// Resumed, it did nothing yet.
		const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "", startedAt: 1, background: true } as const;
		bridge.event("c1", { ...run, state: "done", durationMs: 5 });
		expect(told()).toHaveLength(1);
		bridge.event("c1", { ...run, startedAt: 9, state: "running" });
		expect(told()).toEqual([]);
	});

	it("keeps what Stop and time made of an agent's run, for a phone that was away", () => {
		let now = 1;
		const bridge = new MirrorBridge(() => now);
		bridge.opened("c1", meta());
		const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "", state: "running", startedAt: 1, background: true } as const;
		bridge.event("c1", run);
		now = 3001;
		bridge.event("c1", { kind: "turn-cancelled", sessionId: "s", durationMs: 3000 });
		now += 60_000;
		expect(bridge.agentRuns()).toMatchObject([{ event: { state: "cancelled", durationMs: 3000 } }]);
		bridge.event("c1", { ...run, runId: "r2", startedAt: now });
		now += 500;
		bridge.event("c1", { ...run, runId: "r2", startedAt: now - 500, state: "failed" });
		expect(bridge.agentRuns()[1]).toMatchObject({ event: { state: "failed", durationMs: 500 } });
	});

	it("lets go of ended runs before one that still works", () => {
		const bridge = new MirrorBridge(() => 1);
		bridge.opened("c1", meta());
		const run = { kind: "agent-run", sessionId: "s", runId: "works", agent: "codex", parentToolUseId: null, title: "Review", model: "", state: "running", startedAt: 1, background: true } as const;
		bridge.event("c1", run);
		for (let i = 0; i < 500; i++) bridge.event("c1", { ...run, runId: `r${i}`, state: "done", durationMs: 1 });
		const kept = bridge.agentRuns().map((update) => (update.type === "event" && update.event.kind === "agent-run" ? update.event.runId : ""));
		expect(kept).toContain("works");
		expect(kept).toContain("r499");
		expect(kept.length).toBeLessThan(500);
	});

	it("knows which approvals still wait", () => {
		const bridge = new MirrorBridge();
		bridge.opened("c1", meta());
		bridge.event("c1", { kind: "mirror-approval", request: { id: "r1", toolName: "Bash", input: {} } });
		expect(bridge.pendingApproval("c1", "r1")).toBe(true);
		bridge.event("c1", { kind: "mirror-decided", requestId: "r1", decision: "deny" });
		expect(bridge.pendingApproval("c1", "r1")).toBe(false);
		expect(bridge.pendingApproval("c1", "r2")).toBe(false);
	});

	it("passes on commands only for chats it has", () => {
		const bridge = new MirrorBridge();
		const got: MirrorCommand[] = [];
		bridge.handleCommands((c) => got.push(c));
		bridge.opened("c1", meta());
		bridge.command({ type: "stop", chatId: "c1" });
		bridge.command({ type: "stop", chatId: "c2" });
		expect(got).toEqual([{ type: "stop", chatId: "c1" }]);
	});
});
