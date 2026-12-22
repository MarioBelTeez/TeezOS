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

function connect(bridge: MirrorBridge, token = TOKEN, states: MirrorState[] = []): MirrorClient {
	client = new MirrorClient({ bridge, url, token, isAway: () => true, fetch: tailnetFetch, flushMs: 10, presenceMs: 20, delays: [20], onState: (s) => states.push(s) });
	client.start();
	return client;
}

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "mirror-client-"));
	await writeFile(path.join(dir, "mirror-token"), TOKEN);
	hub = new MirrorHub();
	server = createPhoneServer({ ...loadConfig({ TEEZ_PHONE_LOGIN: "owner@github" }), appDir: dir, port: 0 }, [createMirrorRoute({ hub, secretsDir: dir, heartbeatMs: 20 })]);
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
		expect(res.status).toBe(202);
		await until(() => got.length === 1);
		expect(got[0]).toEqual({ type: "send", chatId: "chat-1", text: "what is this", images: [{ mediaType: "image/png", data }] });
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
