import { describe, expect, it } from "vitest";
import { formatWorker, lastReply, leadContext, parseSpawn, workerState } from "./orchestrator.ts";
import type { Card } from "../renderer/chat/reduce.ts";

describe("parseSpawn", () => {
	it("takes a valid request and trims it", () => {
		expect(parseSpawn({ agent: "agy", task: "  read the docs  ", model: "gemini-3.8-flash-high", title: " Docs\n check ", workspace: "TeezMind" })).toEqual({
			agent: "agy",
			task: "read the docs",
			model: "gemini-3.8-flash-high",
			title: "Docs check",
			workspace: "TeezMind",
		});
	});

	it("refuses anything else", () => {
		expect(parseSpawn(null)).toBeNull();
		expect(parseSpawn({ agent: "gpt", task: "x" })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "   " })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x".repeat(20_001) })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x", model: "opus; rm -rf" })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x", effort: 3 })).toBeNull();
	});
});

const card = (c: Record<string, unknown>, id = "c1"): Card => ({ id, ...c }) as Card;

describe("worker state", () => {
	it("is waiting while an approval is pending, else working, error or idle", () => {
		expect(workerState([card({ kind: "approval", requestId: "r", toolName: "Bash", input: {}, decision: "pending" })], true)).toBe("waiting");
		expect(workerState([card({ kind: "user", text: "go" })], true)).toBe("working");
		expect(workerState([card({ kind: "error", reason: "x", text: "boom" })], false)).toBe("error");
		expect(workerState([card({ kind: "assistant", text: "done" })], false)).toBe("idle");
	});

	it("takes the reply to the newest message only", () => {
		expect(lastReply([card({ kind: "user", text: "a" }), card({ kind: "assistant", text: " first " }), card({ kind: "tool", name: "Read" })])).toBe("first");
		expect(lastReply([card({ kind: "assistant", text: "old" }), card({ kind: "user", text: "again" })])).toBe("");
	});
});

describe("wording", () => {
	it("clips a long reply in the preview but not in read", () => {
		const worker = { id: "w1", agent: "claude" as const, model: "", workspace: "T", title: "t", state: "idle" as const, reply: "x".repeat(2000) };
		expect(formatWorker(worker)).toContain("500 more characters: teezos read <id>");
		expect(formatWorker(worker, true)).not.toContain("more characters");
	});

	it("the Lead's note names the command's full path", () => {
		expect(leadContext({ cli: "C:/Users/a/.teezos/bin/teezos" })).toContain("full path: C:/Users/a/.teezos/bin/teezos");
		expect(leadContext({ powershell: true })).toContain("$env:TEEZOS_URL/run");
	});
});

describe("argsToCall", () => {
	it("maps every command to its request", async () => {
		const { argsToCall } = await import("./orchestrator.ts");
		expect(argsToCall(["status"])).toEqual({ method: "GET", path: "/status" });
		expect(argsToCall(["spawn", "--agent", "codex", "--title=Review", "Review", "src/"])).toEqual({ method: "POST", path: "/workers", body: { agent: "codex", task: "Review src/", title: "Review" } });
		expect(argsToCall(["wait", "w1", "w2", "--timeout", "30"])).toEqual({ method: "POST", path: "/wait", body: { ids: ["w1", "w2"], timeout: 30 } });
		expect(argsToCall(["send", "w1", "go", "on"])).toEqual({ method: "POST", path: "/workers/w1/message", body: { text: "go on" } });
		expect(argsToCall(["read", "w1/../x"])).toEqual({ method: "GET", path: "/workers/w1%2F..%2Fx" });
		expect(argsToCall(["stop"])).toEqual({ error: "stop needs a worker id: teezos stop w1" });
		expect(argsToCall(["rm"])).toHaveProperty("error");
	});
});
