import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIRROR_TOKEN_HEADER } from "../../../../src/shared/mirror.ts";
import { loadConfig } from "../config.ts";
import { createPhoneServer } from "../http.ts";
import { MirrorHub } from "../mirror/hub.ts";
import { createMirrorRoute } from "./mirror.ts";

const TOKEN = "t".repeat(48);
const login = { "tailscale-user-login": "owner@github" };
const json = { ...login, "content-type": "application/json" };
const pc = { ...json, [MIRROR_TOKEN_HEADER]: TOKEN };
let dir: string;
let server: Server;
let base: string;
let hub: MirrorHub;

const chat = { id: "chat-1", title: "fix build", agent: "claude", workspace: "TeezMind", model: "opus", updatedAt: 1, cards: [{ id: "c1", kind: "user", text: "hi" }], running: false, sessionId: "" };

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "phone-mirror-route-"));
	await writeFile(path.join(dir, "mirror-token"), `${TOKEN}\n`);
	hub = new MirrorHub();
	server = createPhoneServer({ ...loadConfig({ TEEZ_PHONE_LOGIN: "owner@github" }), appDir: dir, port: 0 }, [createMirrorRoute({ hub, secretsDir: dir, heartbeatMs: 20 })]);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterEach(async () => {
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
	await rm(dir, { recursive: true, force: true });
});

const post = (url: string, headers: Record<string, string>, body: unknown) => fetch(`${base}${url}`, { method: "POST", headers, body: JSON.stringify(body) });

/** Opens the PC's command stream and collects the commands it receives. */
function openCommands(): Promise<{ commands: unknown[]; close: () => void }> {
	return new Promise((resolve, reject) => {
		const commands: unknown[] = [];
		const req = httpRequest(`${base}/api/mirror/pc/commands`, { headers: pc }, (res) => {
			if (res.statusCode !== 200) return reject(new Error(`status ${res.statusCode}`));
			let buffer = "";
			res.setEncoding("utf8");
			res.on("data", (chunk: string) => {
				buffer += chunk;
				for (;;) {
					const end = buffer.indexOf("\n\n");
					if (end < 0) break;
					const frame = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (frame.startsWith("data: ")) commands.push(JSON.parse(frame.slice(6)));
				}
				resolve({ commands, close: () => req.destroy() });
			});
		});
		req.on("error", () => undefined);
		req.end();
	});
}

const until = async (check: () => boolean): Promise<void> => {
	for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("mirror route: PC side", () => {
	it("refuses the PC without the right token", async () => {
		expect((await post("/api/mirror/pc/sync", json, { chats: [] })).status).toBe(401);
		expect((await post("/api/mirror/pc/sync", { ...json, [MIRROR_TOKEN_HEADER]: "x".repeat(48) }, { chats: [] })).status).toBe(401);
		expect((await post("/api/mirror/pc/sync", pc, { chats: [] })).status).toBe(200);
	});

	it("answers 503 until the token is set up on the server", async () => {
		await rm(path.join(dir, "mirror-token"));
		expect((await post("/api/mirror/pc/sync", pc, { chats: [] })).status).toBe(503);
	});

	it("still needs the tailnet identity", async () => {
		const res = await post("/api/mirror/pc/sync", { "content-type": "application/json", [MIRROR_TOKEN_HEADER]: TOKEN }, { chats: [] });
		expect(res.status).toBe(403);
	});

	it("takes a sync and updates, skipping broken ones", async () => {
		const res = await post("/api/mirror/pc/sync", pc, { chats: [chat, { id: "bad" }], away: true });
		expect(await res.json()).toEqual({ chats: 1 });
		await post("/api/mirror/pc/updates", pc, {
			updates: [{ type: "event", chatId: "chat-1", event: { kind: "text", sessionId: "", text: "done" }, title: "fix build", updatedAt: 2 }, { type: "nonsense" }],
		});
		const got = (await (await fetch(`${base}/api/mirror/chats/chat-1`, { headers: login })).json()) as { cards: unknown[] };
		expect(got.cards).toHaveLength(2);
	});
});

describe("mirror route: phone side", () => {
	beforeEach(async () => {
		await post("/api/mirror/pc/sync", pc, { chats: [chat] });
	});

	it("lists the PC's chats and whether the PC is connected", async () => {
		const list = (await (await fetch(`${base}/api/mirror`, { headers: login })).json()) as { connected: boolean; chats: { id: string }[] };
		expect(list.connected).toBe(false);
		expect(list.chats.map((c) => c.id)).toEqual(["chat-1"]);
	});

	it("409s a message while the PC is away, and passes it on once connected", async () => {
		expect((await post("/api/mirror/chats/chat-1/messages", json, { text: "hello" })).status).toBe(409);
		const stream = await openCommands();
		await until(() => hub.connected);
		expect((await post("/api/mirror/chats/chat-1/messages", json, { text: "hello" })).status).toBe(202);
		expect((await post("/api/mirror/chats/chat-1/stop", json, {})).status).toBe(202);
		expect((await post("/api/mirror/chats/chat-1/approve", json, { requestId: "r1", decision: "allow", updatedInput: { answers: { Q: "A" } } })).status).toBe(202);
		await until(() => stream.commands.length === 3);
		expect(stream.commands).toEqual([
			{ type: "send", chatId: "chat-1", text: "hello" },
			{ type: "stop", chatId: "chat-1" },
			{ type: "approve", chatId: "chat-1", requestId: "r1", decision: "allow", updatedInput: { answers: { Q: "A" } } },
		]);
		stream.close();
		await until(() => !hub.connected);
		expect(hub.connected).toBe(false);
	});

	it("refuses bad input and unknown chats", async () => {
		await openCommands();
		await until(() => hub.connected);
		expect((await post("/api/mirror/chats/chat-1/messages", json, { text: "  " })).status).toBe(400);
		expect((await post("/api/mirror/chats/chat-1/approve", json, { requestId: "r1", decision: "maybe" })).status).toBe(400);
		expect((await post("/api/mirror/chats/nope/messages", json, { text: "hi" })).status).toBe(404);
		expect((await fetch(`${base}/api/mirror/chats/..%2Fx`, { headers: login })).status).toBe(404);
	});

	it("does not let the phone reach the PC side", async () => {
		expect((await post("/api/mirror/pc/updates", json, { updates: [] })).status).toBe(401);
	});
});
