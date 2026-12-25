import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { ChatBridge } from "./bridge.ts";

type Seen = { url: string; key: string | undefined; body: Record<string, unknown> };
const open: { close: () => void }[] = [];
afterEach(() => {
	for (const x of open.splice(0)) x.close();
});

async function setup(reply: (res: ServerResponse, seen: Seen, req: IncomingMessage) => void, pingMs?: number): Promise<{ ask: (init?: RequestInit, path?: string) => Promise<Response>; seen: Seen[]; upstream: Server }> {
	const seen: Seen[] = [];
	const upstream = createServer((req, res) => {
		let raw = "";
		req.on("data", (d) => (raw += d));
		req.on("end", () => {
			const one = { url: req.url ?? "", key: req.headers.authorization, body: JSON.parse(raw) as Record<string, unknown> };
			seen.push(one);
			reply(res, one, req);
		});
	});
	await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
	const baseUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`;
	const bridge = new ChatBridge((id) => (id === "lab" ? { baseUrl, key: "sk-real-key", signatures: false } : null), pingMs);
	await bridge.start();
	open.push(bridge, { close: () => (upstream.close(), upstream.closeAllConnections()) });
	const ask = (init: RequestInit = {}, path = "/responses"): Promise<Response> =>
		fetch(`${bridge.urlFor("lab")}${path}`, { method: "POST", headers: { Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ model: "m", input: "hi" }), ...init });
	return { ask, seen, upstream };
}
const sse = (res: ServerResponse, ...data: unknown[]): void => {
	if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream" });
	for (const d of data) res.write(`data: ${typeof d === "string" ? d : JSON.stringify(d)}\n\n`);
};
const word = (content: string, finish_reason: string | null = null): unknown => ({ choices: [{ delta: { content }, finish_reason }] });

describe("ChatBridge", () => {
	test("asks the real server with the real key and translates the stream", async () => {
		const { ask, seen } = await setup((res) => (sse(res, word("héllo"), word("", "stop"), "[DONE]"), res.end()));
		const text = await (await ask()).text();
		expect(seen[0]).toMatchObject({ url: "/v1/chat/completions", key: "Bearer sk-real-key", body: { model: "m", messages: [{ role: "user", content: "hi" }] } });
		expect(text).toContain('"delta":"héllo"');
		expect(text).toContain("event: response.completed");
	});

	test("answers only Codex: no token, another path or an unknown provider get nothing", async () => {
		const { ask, seen } = await setup((res) => res.end());
		expect((await ask({ headers: {} })).status).toBe(401);
		expect((await ask({ headers: { Authorization: "Bearer nope" } })).status).toBe(401);
		expect((await ask({}, "/models")).status).toBe(404);
		expect((await ask({}, "/../gone/responses")).status).toBe(404);
		expect((await ask({ body: "{" })).status).toBe(400);
		expect(seen).toHaveLength(0);
	});

	test("passes a refusal on with its reason, never the key", async () => {
		const { ask } = await setup((res) => (res.writeHead(429), res.end(JSON.stringify({ error: { message: "slow down, sk-real-key" } }))));
		const answer = await ask();
		expect(answer.status).toBe(429);
		expect(await answer.json()).toMatchObject({ error: { message: "slow down, •••" } });
	});

	test("asks again without the token count when the server refuses it", async () => {
		const { ask, seen } = await setup((res, one) => {
			if (one.body["stream_options"]) return void (res.writeHead(422), res.end('{"detail":"stream_options: extra field"}'));
			sse(res, word("ok", "stop"));
			res.end();
		});
		expect(await (await ask()).text()).toContain("response.completed");
		expect(seen).toHaveLength(2);
	});

	test("takes an answer that is not streamed", async () => {
		const { ask } = await setup((res) => (res.writeHead(200, { "Content-Type": "application/json" }), res.end(JSON.stringify({ choices: [{ message: { content: "whole" } }] }))));
		expect(await (await ask()).text()).toContain('"text":"whole"');
	});

	test("does not follow a redirect", async () => {
		const { ask, seen } = await setup((res) => (res.writeHead(307, { Location: "/elsewhere" }), res.end()));
		expect((await ask()).status).toBe(502);
		expect(seen).toHaveLength(1);
	});

	test("an answer cut off halfway is a broken stream, so Codex retries; an empty one says so", async () => {
		const cut = await setup((res) => (sse(res, word("hal")), setTimeout(() => res.destroy(), 30)));
		await expect(cut.ask().then((r) => r.text())).rejects.toThrow();
		const empty = await setup((res) => (sse(res, ": hi"), res.end()));
		expect(await (await empty.ask()).text()).toContain("response.failed");
	});

	test("says the server is off", async () => {
		const { ask, upstream } = await setup((res) => res.end());
		await new Promise((r) => upstream.close(r));
		const answer = await ask();
		expect(answer.status).toBe(502);
		expect(await answer.text()).toContain("Is the server running?");
	});

	test("keeps the line alive while the model thinks", async () => {
		const { ask } = await setup((res) => (sse(res, word("")), setTimeout(() => (sse(res, word("done", "stop"), "[DONE]"), res.end()), 120)), 20);
		expect(await (await ask()).text()).toContain("response.in_progress");
	});

	test("stopping the turn stops the model", async () => {
		let stopped: () => void = () => {};
		const hungUp = new Promise<void>((r) => (stopped = r));
		const { ask } = await setup((res) => (res.on("close", stopped), sse(res, word("a"))));
		const turn = new AbortController();
		const answer = await ask({ signal: turn.signal });
		await answer.body?.getReader().read();
		turn.abort();
		await hungUp;
	});
});
