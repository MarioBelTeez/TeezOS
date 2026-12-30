import { describe, expect, it } from "vitest";
import { AGY_CALL, AGY_CURL, capWorkerPermission, cliAccess, formatManifest, formatWorker, lastReply, leadContext, parseSpawn, workerModel, workerState } from "./orchestrator.ts";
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
		expect(parseSpawn({ agent: "claude", task: "refactor auth", worktree: true })).toEqual({
			agent: "claude",
			task: "refactor auth",
			worktree: true,
		});
		expect(parseSpawn({ agent: "claude", task: "refactor auth", worktree: "auth-branch" })).toEqual({
			agent: "claude",
			task: "refactor auth",
			worktree: "auth-branch",
		});
	});

	it("refuses anything else", () => {
		expect(parseSpawn(null)).toBeNull();
		expect(parseSpawn({ agent: "gpt", task: "x" })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "   " })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x".repeat(20_001) })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x", model: "opus; rm -rf" })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x", model: "--dangerously-skip" })).toBeNull();
		expect(parseSpawn({ agent: "claude", task: "x", model: ".hidden" })).toBeNull();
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
	it("clips a long reply in the preview but not in read, and renders compact workers as one line", () => {
		const worker = { id: "w1", agent: "claude" as const, model: "", workspace: "T", title: "t", state: "idle" as const, reply: "x".repeat(2000) };
		expect(formatWorker(worker)).toContain("500 more characters: teezos read <id>");
		expect(formatWorker(worker, true)).not.toContain("more characters");
		expect(formatWorker({ ...worker, compact: true })).toBe("[w1] claude · idle · t (T)");
		expect(formatWorker({ ...worker, compact: true }, true)).toContain("x".repeat(2000));
	});

	it("the Lead's note names the command's full path and key coordination rules", () => {
		const cliNote = leadContext({ cli: "C:/Users/a/.teezos/bin/teezos" });
		expect(cliNote).toContain("full path: C:/Users/a/.teezos/bin/teezos");
		expect(cliNote).toContain("540s");
		expect(cliNote).toContain("Loop `wait`");
		expect(cliNote).toContain("disjoint files");
		expect(cliNote).toContain("teezos close ID");
		expect(leadContext({ powershell: true })).toContain("$env:TEEZOS_URL/run");
		expect(AGY_CALL).toContain("-TimeoutSec 600");
	});

	it("off Windows a sandboxed shell gets a curl line as well, never PowerShell", () => {
		expect(cliAccess({ cli: "/home/a/.teezos/bin/teezos" })).not.toContain("curl");
		const note = leadContext({ cli: "/home/a/.teezos/bin/teezos", curl: AGY_CURL });
		expect(note).toContain("full path: /home/a/.teezos/bin/teezos");
		expect(note).toContain('"$TEEZOS_URL/run"');
		expect(note).not.toContain("PowerShell");
	});

	it("caps worker permission to the stricter of the Lead's mode and the worker's default", () => {
		// Lead in plan caps Claude auto -> plan, Agy accept-edits -> plan, Codex auto-edit -> ask
		expect(capWorkerPermission("claude", "plan", "claude", "auto")).toBe("plan");
		expect(capWorkerPermission("claude", "plan", "agy", "accept-edits")).toBe("plan");
		expect(capWorkerPermission("claude", "plan", "codex", "auto-edit")).toBe("ask");
		// Lead in default (ask) caps Claude auto -> default, Agy full-auto -> ask
		expect(capWorkerPermission("claude", "default", "claude", "auto")).toBe("default");
		expect(capWorkerPermission("claude", "default", "agy", "full-auto")).toBe("ask");
		// Lead in bypassPermissions never relaxes a stricter default
		expect(capWorkerPermission("claude", "bypassPermissions", "codex", "ask")).toBe("ask");
		expect(capWorkerPermission("claude", "bypassPermissions", "claude", "acceptEdits")).toBe("acceptEdits");
		// Lead in auto (rank 3) caps Agy full-auto (rank 4) -> accept-edits (rank 2)
		expect(capWorkerPermission("claude", "auto", "agy", "full-auto")).toBe("accept-edits");
	});
});

describe("argsToCall", () => {
	it("maps every command to its request", async () => {
		const { argsToCall } = await import("./orchestrator.ts");
		expect(argsToCall(["status"])).toEqual({ method: "GET", path: "/status" });
		expect(argsToCall(["spawn", "--agent", "codex", "--title=Review", "Review", "src/"])).toEqual({ method: "POST", path: "/workers", body: { agent: "codex", task: "Review src/", title: "Review" } });
		expect(argsToCall(["spawn", "--agent", "claude", "--worktree", "Isolate", "edits"])).toEqual({ method: "POST", path: "/workers", body: { agent: "claude", task: "Isolate edits", worktree: true } });
		expect(argsToCall(["spawn", "--agent", "claude", "--worktree=feat-x", "Isolate", "edits"])).toEqual({ method: "POST", path: "/workers", body: { agent: "claude", task: "Isolate edits", worktree: "feat-x" } });
		expect(argsToCall(["worktrees"])).toEqual({ method: "GET", path: "/worktrees" });
		expect(argsToCall(["diff", "w1"])).toEqual({ method: "GET", path: "/workers/w1/diff" });
		expect(argsToCall(["merge", "w1", "--message", "feat: done"])).toEqual({ method: "POST", path: "/workers/w1/merge", body: { message: "feat: done" } });
		expect(argsToCall(["wait", "w1", "w2", "--timeout", "30"])).toEqual({ method: "POST", path: "/wait", body: { ids: ["w1", "w2"], timeout: 30 } });
		expect(argsToCall(["send", "w1", "go", "on"])).toEqual({ method: "POST", path: "/workers/w1/message", body: { text: "go on" } });
		expect(argsToCall(["read", "w1/../x"])).toEqual({ method: "GET", path: "/workers/w1%2F..%2Fx" });
		expect(argsToCall(["stop"])).toEqual({ error: "stop needs a worker id: teezos stop w1" });
		expect(argsToCall(["close", "w1"])).toEqual({ method: "POST", path: "/workers/w1/close" });
		expect(argsToCall(["close"])).toEqual({ error: "close needs a worker id: teezos close w1" });
		expect(argsToCall(["rm"])).toHaveProperty("error");
	});
});

describe("the user's own models", () => {
	const manifest = { providers: [], claudeUsage: null, agyUsage: null, workspaces: [], leadWorkspace: "", workers: [] };

	it("may be named for a codex worker only", () => {
		expect(parseSpawn({ agent: "codex", task: "x", model: "api:openrouter:org/model:free" })?.model).toBe("api:openrouter:org/model:free");
		expect(parseSpawn({ agent: "claude", task: "x", model: "api:ollama:qwen3:8b" })).toBeNull();
		expect(parseSpawn({ agent: "codex", task: "x", model: "api:ollama:" })).toBeNull();
	});

	it("are listed in status, free and paid apart", () => {
		const text = formatManifest({ ...manifest, ownModels: [{ id: "api:ollama:q", label: "q, Ollama", local: true }, { id: "api:groq:l", label: "l, Groq", local: false }] });
		expect(text).toMatch(/free.*api:ollama:q \(q, Ollama\)$/m);
		expect(text).toMatch(/paid.*api:groq:l \(l, Groq\)$/m);
		expect(formatManifest(manifest)).not.toContain("own models");
	});
});

it("the lead is told to use the user's other AIs, not its own subagents", () => {
	const text = leadContext({ cli: "teezos" });
	expect(text).toContain("not with your own built-in subagents");
	expect(text).toContain("spread them over the AIs");
});

describe("workerModel", () => {
	it("keeps workers off Claude's strongest unless the Lead asks for it", () => {
		expect(workerModel("claude", undefined, "opus")).toBe("sonnet");
		expect(workerModel("claude", undefined, "fable")).toBe("sonnet");
		expect(workerModel("claude", undefined, "")).toBe("sonnet");
		expect(workerModel("claude", undefined, "haiku")).toBe("haiku");
		expect(workerModel("claude", "opus", "haiku")).toBe("opus");
	});

	it("leaves the other AIs on the user's default", () => {
		expect(workerModel("agy", undefined, "gemini-4-carbon-medium")).toBe("gemini-4-carbon-medium");
		expect(workerModel("codex", undefined, "")).toBe("");
	});
});
