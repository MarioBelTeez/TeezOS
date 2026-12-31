import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Orchestrator } from "./service.ts";
import { startOrchestratorServer, type OrchestratorServer } from "./server.ts";
import { cmdShim, installCli, leadEnv, shShim, type CliPaths } from "./cli.ts";
import { AGY_CALL, AGY_CURL } from "../../shared/orchestrator.ts";

/** The real `teezos` script, run with Node, against the real server and a real Orchestrator. */

let server: OrchestratorServer;
let orchestrator: Orchestrator;
let token: string;
let home: string;
let cli: CliPaths;
const sent: { chatId: string; text: string }[] = [];

beforeAll(async () => {
	let next = 0;
	orchestrator = new Orchestrator({
		create: (o) => ({ chatId: `chat-${(next += 1)}`, model: o.model ?? "", permission: "default", effort: "" }),
		send: (chatId, text) => {
			sent.push({ chatId, text });
			return true;
		},
		stop: () => undefined,
		workspaces: () => [{ id: "ws1", name: "TeezMind" }],
		workspaceOf: () => "ws1",
		providers: async () => [
			{ id: "claude", ready: true, note: "max", models: [{ id: "opus", label: "Opus 5.5" }] },
			{ id: "codex", ready: false, note: "codex-logged-out", models: [] },
		],
		usage: async () => ({ claudeUsage: { fiveHour: { pct: 30, resetsAt: null }, weekly: null, weeklyOpus: null, weeklySonnet: null, models: [] }, agyUsage: null }),
		announce: () => undefined,
	});
	token = orchestrator.newLead();
	orchestrator.bindLead(token, "lead");
	server = await startOrchestratorServer(orchestrator, undefined, undefined, {
		recall: async (_chatId, rest) => ({ text: `recalled: ${rest.join(" ")}` }),
		skills: async (_chatId, rest) => ({ text: `skills: ${rest.join(" ") || "list"}` }),
		checkpoints: async (_chatId, rest) => ({ text: `checkpoints: ${rest.join(" ") || "list"}` }),
		doctor: async (_chatId, rest) => ({ text: `doctor: ${rest.includes("--fix") ? "fixed" : "checked"}` }),
	});
	home = await mkdtemp(join(tmpdir(), "teezos-cli-"));
	cli = await installCli(home, process.execPath);
});

afterAll(async () => {
	server.close();
	await rm(home, { recursive: true, force: true });
});

function teezos(args: string[], env: Record<string, string> = { TEEZOS_URL: server.url, TEEZOS_TOKEN: token }, input?: string): Promise<{ code: number; out: string; err: string }> {
	return new Promise((resolve) => {
		const child = execFile(process.execPath, [cli.script, ...args], { env: { ...process.env, TEEZOS_URL: "", TEEZOS_TOKEN: "", ...env }, timeout: 20_000 }, (error, stdout, stderr) => {
			resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, out: String(stdout), err: String(stderr) });
		});
		if (input !== undefined) {
			child.stdin?.end(input);
		} else child.stdin?.end();
	});
}

function raw(path: string, headers: Record<string, string>): Promise<number> {
	const url = new URL(server.url);
	return new Promise((resolve, reject) => {
		const req = request({ host: url.hostname, port: url.port, path, headers }, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", reject);
		req.end();
	});
}

describe("teezos command against the orchestrator server", () => {
	it("prints help without needing TeezOS", async () => {
		const result = await teezos(["help"], {});
		expect(result.code).toBe(0);
		expect(result.out).toContain("teezos spawn --agent claude|codex|agy");
	});

	it("refuses outside a Lead chat", async () => {
		const result = await teezos(["status"], {});
		expect(result.code).toBe(2);
		expect(result.err).toContain("only works inside a chat in TeezOS");
	});

	it("refuses a wrong token", async () => {
		const result = await teezos(["status"], { TEEZOS_URL: server.url, TEEZOS_TOKEN: "wrong" });
		expect(result.code).toBe(1);
		expect(result.err).toContain("no valid token");
	});

	it("refuses a request whose Host is not the loopback address (DNS rebinding)", async () => {
		const port = new URL(server.url).port;
		expect(await raw("/status", { authorization: `Bearer ${token}`, host: `evil.example:${port}` })).toBe(403);
		expect(await raw("/status", { authorization: `Bearer ${token}`, host: `127.0.0.1:${port}` })).toBe(200);
	});

	it("status shows who is ready, models and plan left", async () => {
		const result = await teezos(["status"]);
		expect(result.code).toBe(0);
		expect(result.out).toContain("claude · Claude Code: ready");
		expect(result.out).toContain("models: opus (Opus 5.5)");
		expect(result.out).toContain("5-hour 70% left");
		expect(result.out).toContain("codex · Codex (ChatGPT): not ready (codex-logged-out)");
		expect(result.out).toContain("Workspaces: TeezMind (yours: TeezMind)");
	});

	it("spawn, read, send, wait, stop and list a worker", async () => {
		const spawned = await teezos(["spawn", "--agent", "claude", "--model", "opus", "--title", "Bug hunt", "Find bugs in src/"]);
		expect(spawned.code).toBe(0);
		expect(spawned.out).toContain("Started w1");
		expect(spawned.out).toContain("[w1] claude/opus · working · Bug hunt (TeezMind)");
		expect(sent.at(-1)).toEqual({ chatId: "chat-1", text: "Find bugs in src/" });

		orchestrator.event("chat-1", { kind: "text-delta", sessionId: "s", text: "Two bugs: a and b." });
		orchestrator.event("chat-1", { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null });
		const read = await teezos(["read", "w1"]);
		expect(read.out).toContain("Two bugs: a and b.");

		const send = await teezos(["send", "w1", "-"], undefined, "Fix both,\nthen report.");
		expect(send.out).toContain("Sent to w1");
		expect(sent.at(-1)).toEqual({ chatId: "chat-1", text: "Fix both,\nthen report." });

		const waiting = teezos(["wait", "w1", "--timeout", "10"]);
		setTimeout(() => {
			orchestrator.event("chat-1", { kind: "text-delta", sessionId: "s", text: "Fixed." });
			orchestrator.event("chat-1", { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null });
		}, 300);
		const waited = await waiting;
		expect(waited.out).toContain("[w1] claude/opus · idle");
		expect(waited.out).toContain("reply: Fixed.");

		expect((await teezos(["stop", "w1"])).out).toContain("Stopped w1");
		expect((await teezos(["list"])).out).toContain("[w1]");
		expect((await teezos(["close", "w1"])).out).toContain("Closed w1");
	});

	it("explains a bad spawn and an unknown worker", async () => {
		const bad = await teezos(["spawn", "--agent", "gpt", "task"]);
		expect(bad.code).toBe(1);
		expect(bad.err).toContain("spawn needs --agent claude|codex|agy");
		const missing = await teezos(["read", "w42"]);
		expect(missing.err).toContain("No worker w42");
	});

	it("cancels an abandoned wait when the client disconnects", async () => {
		const spawned = await teezos(["spawn", "--agent", "claude", "long wait"]);
		expect(spawned.code).toBe(0);
		const match = /Started (w\d+)/.exec(spawned.out);
		const id = match?.[1] ?? "w2";
		const ac = new AbortController();
		const req = fetch(`${server.url}/wait`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			body: JSON.stringify({ ids: [id], timeout: 60 }),
			signal: ac.signal,
		}).catch(() => undefined);
		setTimeout(() => ac.abort(), 150);
		await req;
		// Server stays healthy and responsive after the aborted wait.
		expect((await teezos(["close", id])).out).toContain(`Closed ${id}`);
	});

	it("allows plain (non-Lead) chats to run harness commands (recall, skills, checkpoints, doctor) while blocking worker spawn", async () => {
		const plainToken = orchestrator.newToken(false);
		orchestrator.bindLead(plainToken, "plain-chat-1");
		const plainEnv = { TEEZOS_URL: server.url, TEEZOS_TOKEN: plainToken };

		expect((await teezos(["recall", "updater", "fix"], plainEnv)).out).toContain("recalled: updater fix");
		expect((await teezos(["skills", "draft", "my-skill", "-"], plainEnv, "# Skill body")).out).toContain("skills: draft my-skill # Skill body");
		expect((await teezos(["checkpoints", "list"], plainEnv)).out).toContain("checkpoints: list");
		expect((await teezos(["doctor", "--fix"], plainEnv)).out).toContain("doctor: fixed");

		const deniedSpawn = await teezos(["spawn", "--agent", "claude", "nope"], plainEnv);
		expect(deniedSpawn.code).toBe(1);
		expect(deniedSpawn.err).toContain("Teez Orchestrator");
	});
});

describe("an Antigravity Lead's PowerShell line", () => {
	it.runIf(process.platform === "win32")("runs teezos commands through /run, with quotes and non-ASCII intact", async () => {
		const run = (args: string): Promise<string> =>
			new Promise((resolve) => {
				execFile(
					"powershell.exe",
					["-NoProfile", "-NonInteractive", "-Command", AGY_CALL.replace("ARGS", args)],
					{ env: { ...process.env, TEEZOS_URL: server.url, TEEZOS_TOKEN: token }, timeout: 30_000 },
					(_error, stdout, stderr) => resolve(String(stdout) + String(stderr)),
				);
			});
		expect(await run("'status'")).toContain("claude · Claude Code: ready");
		const before = sent.length;
		expect(await run("'spawn','--agent','claude','--title','Quotes','Say ''hi'' – café'")).toContain("Started w");
		expect(sent.slice(before)).toEqual([expect.objectContaining({ text: "Say 'hi' – café" })]);
		expect(await run("'read','w404'")).toContain("No worker w404");
	}, 60_000);
});

describe("an Antigravity chat's curl line on macOS and Linux", () => {
	it.runIf(process.platform !== "win32")("runs teezos commands through /run", async () => {
		const out = await new Promise<string>((resolve) => {
			execFile("/bin/sh", ["-c", AGY_CURL.replace("ARGS", '"status"')], { env: { ...process.env, TEEZOS_URL: server.url, TEEZOS_TOKEN: token }, timeout: 30_000 }, (_error, stdout, stderr) => resolve(String(stdout) + String(stderr)));
		});
		expect((JSON.parse(out) as { text: string }).text).toContain("claude · Claude Code: ready");
	}, 60_000);
});

describe("cli files", () => {
	it("writes the script and both shims", async () => {
		expect(await readFile(cli.script, "utf8")).toContain("TEEZOS_TOKEN");
		expect(await readFile(cli.cmd, "utf8")).toContain("ELECTRON_RUN_AS_NODE=1");
	});

	it("shims quote paths with spaces and single quotes", () => {
		expect(cmdShim("C:\\Program Files\\TeezOS\\TeezOS.exe", "C:\\Users\\a\\.teezos\\bin\\teezos.mjs")).toBe(
			'@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Program Files\\TeezOS\\TeezOS.exe" "C:\\Users\\a\\.teezos\\bin\\teezos.mjs" %*\r\n',
		);
		expect(shShim("C:\\Program Files\\Tee'z\\TeezOS.exe", "C:\\u\\teezos.mjs")).toBe(
			"#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec 'C:/Program Files/Tee'\\''z/TeezOS.exe' 'C:/u/teezos.mjs' \"$@\"\n",
		);
	});

	it("puts the command first on the PATH the process already uses", () => {
		expect(leadEnv({ Path: "C:\\Windows" }, "http://127.0.0.1:1", "t", "C:\\bin", ";")).toEqual({ TEEZOS_URL: "http://127.0.0.1:1", TEEZOS_TOKEN: "t", Path: "C:\\bin;C:\\Windows" });
		expect(leadEnv({}, "u", "t", "/bin2", delimiter)).toEqual({ TEEZOS_URL: "u", TEEZOS_TOKEN: "t", PATH: "/bin2" });
	});
});
