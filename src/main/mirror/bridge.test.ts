import { describe, expect, it } from "vitest";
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

	it("ignores events for chats it never saw", () => {
		const bridge = new MirrorBridge();
		const updates: MirrorUpdate[] = [];
		bridge.onUpdate((u) => updates.push(u));
		bridge.event("nope", { kind: "mirror-user", text: "x" });
		expect(updates).toEqual([]);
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
