import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../phone/server/src/config.ts";
import { createPhoneServer } from "../../../phone/server/src/http.ts";
import { MirrorHub } from "../../../phone/server/src/mirror/hub.ts";
import { createMirrorRoute } from "../../../phone/server/src/routes/mirror.ts";
import type { MirrorCommand, MirrorUpdate } from "../../shared/mirror.ts";
import { MirrorBridge } from "./bridge.ts";
import { coalesce, MirrorClient, type MirrorState } from "./client.ts";

const TOKEN = "k".repeat(43);
let dir: string;
let server: Server;
let url: string;
let hub: MirrorHub;
let client: MirrorClient | null;

/** tailscale serve adds the login header on the real path; the test server needs it added by hand. */
const tailnetFetch: typeof fetch = (input, init) => fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), "tailscale-user-login": "owner@github" } });

const until = async (check: () => boolean): Promise<void> => {
	for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
	expect(check()).toBe(true);
};

function connect(bridge: MirrorBridge, token = TOKEN, states: MirrorState[] = [], fetchImpl: typeof fetch = tailnetFetch): MirrorClient {
	client = new MirrorClient({ bridge, url, token, isAway: () => true, fetch: fetchImpl, flushMs: 10, presenceMs: 20, delays: [20], onState: (s) => states.push(s) });
	client.start();
	return client;
}

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "mirror-client-"));
	await writeFile(path.join(dir, "mirror-token"), TOKEN);
	hub = new MirrorHub();
	server = createPhoneServer({ ...loadConfig({ TEEZ_PHONE_LOGIN: "owner@github" }), appDir: dir, port: 0 }, [createMirrorRoute({ hub, secretsDir: dir, heartbeatMs: 20, ackMs: 300 })]);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
	client = null;
});
afterEach(async () => {
	client?.stop();
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
	await rm(dir, { recursive: true, force: true });
});

const meta = { agent: "claude" as const, workspace: "TeezMind", model: () => "opus" };

describe("MirrorClient", () => {
	it("sends every open chat on connect, then each change as it happens", async () => {
		const bridge = new MirrorBridge();
		bridge.opened("chat-1", meta);
		bridge.event("chat-1", { kind: "mirror-user", text: "fix the build" });
		connect(bridge);
		await until(() => hub.connected && hub.has("chat-1"));
		expect(hub.get("chat-1")).toMatchObject({ title: "fix the build", running: true });

		bridge.event("chat-1", { kind: "text-delta", sessionId: "s", text: "On " });
		bridge.event("chat-1", { kind: "text-delta", sessionId: "s", text: "it" });
		bridge.opened("chat-2", meta);
		await until(() => hub.has("chat-2") && hub.get("chat-1")?.cards.at(-1)?.kind === "assistant");
		expect(hub.get("chat-1")?.cards.at(-1)).toMatchObject({ kind: "assistant", text: "On it" });
		bridge.closed("chat-2");
		await until(() => !hub.has("chat-2"));
	});

	it("tells an agent run that ended while the phone server was out of reach", async () => {
		const bridge = new MirrorBridge();
		bridge.opened("chat-1", meta);
		const run = { kind: "agent-run", sessionId: "s", runId: "r1", agent: "codex", parentToolUseId: null, title: "Review", model: "gpt-6.3-astra", state: "running", startedAt: Date.now(), background: true } as const;
		bridge.event("chat-1", run);
		const first = connect(bridge);
		const state = (): string | undefined => hub.agents().nodes.find((node) => node.kind === "codex")?.status;
		await until(() => state() === "running");
		first.stop();
		await until(() => !hub.connected);
		bridge.event("chat-1", { ...run, state: "done", durationMs: 1200 });
		connect(bridge);
		await until(() => state() === "done");
	});

	it("sends the plan limits once connected and a worker's Lead once it has one: the phone sees the worker under its Lead", async () => {
		const bridge = new MirrorBridge();
		let lead: string | null = null;
		bridge.setUsageSource(async () => ({ at: 7, providers: [{ id: "claude", name: "Claude", fiveHour: { pct: 30, resetsAt: null }, weekly: { pct: 60, resetsAt: null }, extra: [] }] }));
		bridge.opened("lead-1", { ...meta, links: () => ({ role: "lead" }) });
		bridge.opened("w1", { agent: "codex", workspace: "TeezMind", model: () => "gpt-5.5-codex", links: () => ({ role: "worker", leadId: lead }) });
		connect(bridge);
		await until(() => hub.connected && hub.has("w1") && hub.usage !== null);
		expect(hub.usage?.providers[0]?.weekly?.pct).toBe(60);

		lead = "lead-1";
		bridge.event("lead-1", { kind: "text-delta", sessionId: "s", text: "plan" });
		bridge.event("w1", { kind: "text-delta", sessionId: "s2", text: "work" });
		await until(() => hub.agents().nodes.some((n) => n.id === "chat:w1" && n.depth === 1));
		expect(hub.agents().nodes.map((n) => [n.id, n.depth, n.role])).toEqual([
			["chat:lead-1", 0, "lead"],
			["chat:w1", 1, "worker"],
		]);
	});

	it("acts on the phone's commands", async () => {
		const bridge = new MirrorBridge();
		const got: MirrorCommand[] = [];
		bridge.handleCommands((c) => got.push(c));
		bridge.opened("chat-1", meta);
		connect(bridge);
		await until(() => hub.connected && hub.has("chat-1"));
		expect(hub.command({ type: "send", chatId: "chat-1", text: "from the phone" })).toBe(true);
		await until(() => got.length === 1);
		expect(got[0]).toEqual({ type: "send", chatId: "chat-1", text: "from the phone" });
	});

	it("says it takes pictures, and gets a phone's message with a large picture in one piece", async () => {
		const bridge = new MirrorBridge();
		const got: MirrorCommand[] = [];
		bridge.handleCommands((c) => got.push(c));
		bridge.opened("chat-1", meta);
		connect(bridge);
		await until(() => hub.connected && hub.has("chat-1"));
		expect(hub.acceptsImages).toBe(true);
		// A few MB in one SSE frame, arriving in many chunks.
		const data = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13)) + "A".repeat(3_000_000);
		const res = await tailnetFetch(`${url}/api/mirror/chats/chat-1/messages`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "what is this", images: [{ mediaType: "image/png", data }] }),
		});
		expect(res.status).toBe(200);
		await until(() => got.length === 1);
		expect(got[0]).toMatchObject({ type: "send", chatId: "chat-1", text: "what is this", images: [{ mediaType: "image/png", data }] });
	});

	const phoneSend = (chatId: string, body: Record<string, unknown>) =>
		tailnetFetch(`${url}/api/mirror/chats/${chatId}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

	it("confirms a phone message once it is acted on, and acts on a retry of the same message only once", async () => {
		const bridge = new MirrorBridge();
		const got: MirrorCommand[] = [];
		bridge.handleCommands((c) => got.push(c));
		bridge.opened("chat-1", meta);
		connect(bridge);
		await until(() => hub.connected && hub.has("chat-1"));

		const first = await phoneSend("chat-1", { text: "ship it", id: "phone-msg-0001" });
		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ id: "phone-msg-0001", delivered: true });
		const retry = await phoneSend("chat-1", { text: "ship it", id: "phone-msg-0001" });
		expect(retry.status).toBe(200);
		expect(got).toEqual([{ id: "phone-msg-0001", type: "send", chatId: "chat-1", text: "ship it" }]);
	});

	it("does not confirm a command for a chat this PC no longer has: the phone hears it was not delivered", async () => {
		const bridge = new MirrorBridge();
		bridge.handleCommands(() => undefined);
		bridge.opened("chat-1", meta);
		connect(bridge);
		await until(() => hub.connected && hub.has("chat-1"));
		// The server still lists the chat; the PC closed it a moment ago.
		bridge.closed("chat-1");
		const res = await phoneSend("chat-1", { text: "hello?" });
		expect(res.status === 504 || res.status === 404).toBe(true);
	});

	it("never sends acknowledgements to a phone server that does not take them", async () => {
		const paths: string[] = [];
		// An older server: no features header on the command stream, and no ack route.
		const oldServer: typeof fetch = async (input, init) => {
			paths.push(new URL(String(input)).pathname);
			const res = await tailnetFetch(input, init);
			if (!String(input).endsWith("/pc/commands")) return res;
			const headers = new Headers(res.headers);
			headers.delete("x-teez-mirror-features");
			return new Response(res.body, { status: res.status, headers });
		};
		const bridge = new MirrorBridge();
		const got: MirrorCommand[] = [];
		bridge.handleCommands((c) => got.push(c));
		bridge.opened("chat-1", meta);
		connect(bridge, TOKEN, [], oldServer);
		await until(() => hub.connected && hub.has("chat-1"));
		const res = await phoneSend("chat-1", { text: "hi", id: "phone-msg-0002" });
		// The hub waited (this PC said it acks) and heard nothing: not delivered, though the PC did act.
		expect(res.status).toBe(504);
		expect(got).toHaveLength(1);
		expect(paths).not.toContain("/api/mirror/pc/ack");
		expect(hub.connected).toBe(true);
	});

	it("reconnects after the server drops it, with a fresh full sync", async () => {
		const bridge = new MirrorBridge();
		bridge.opened("chat-1", meta);
		connect(bridge);
		await until(() => hub.connected);
		server.closeAllConnections();
		await until(() => !hub.connected);
		bridge.event("chat-1", { kind: "mirror-user", text: "while offline" });
		await until(() => hub.connected && hub.get("chat-1")?.title === "while offline");
	});

	it("says why when the token is wrong", async () => {
		const states: MirrorState[] = [];
		connect(new MirrorBridge(), "w".repeat(43), states);
		await until(() => states.some((s) => s.status === "error"));
		expect(states.find((s) => s.status === "error")?.detail).toMatch(/refused this PC's token/);
		expect(hub.connected).toBe(false);
	});

	it("stops cleanly", async () => {
		const bridge = new MirrorBridge();
		const c = connect(bridge);
		await until(() => hub.connected);
		c.stop();
		await until(() => !hub.connected);
		expect(c.state.status).toBe("off");
	});
});

describe("coalesce", () => {
	it("joins streamed text for one chat, and nothing else", () => {
		const delta = (chatId: string, text: string): MirrorUpdate => ({ type: "event", chatId, event: { kind: "text-delta", sessionId: "s", text }, title: "t", updatedAt: 1 });
		const out = coalesce([delta("a", "He"), delta("a", "llo"), delta("b", "x"), delta("a", "!"), { type: "closed", chatId: "b" }]);
		expect(out.map((u) => (u.type === "event" && u.event.kind === "text-delta" ? `${u.chatId}:${u.event.text}` : u.type))).toEqual(["a:Hello", "b:x", "a:!", "closed"]);
	});
});
