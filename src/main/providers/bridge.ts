import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { ChatAnswer, errorText, toChatRequest, type ChatRequest } from "./chat-api.ts";

/**
 * The translator between Codex and servers that only have the chat API: a
 * small server on this PC only (127.0.0.1, a random port, a random token per
 * run). Codex talks to it as to any provider; it asks the real server and
 * translates the answer. The provider's key stays here: Codex only gets the token.
 */

export type BridgeTarget = { readonly baseUrl: string; readonly key: string | null; readonly signatures: boolean };

const MAX_BODY = 64 * 1024 * 1024;
const MAX_ERROR = 64 * 1024;
/** Codex gives up on a silent stream; a slow local model can think longer than that. */
const PING_MS = 20_000;

export class ChatBridge {
	readonly token = randomBytes(24).toString("hex");
	readonly #target: (id: string) => BridgeTarget | null;
	readonly #pingMs: number;
	#server: Server | null = null;
	#ready: Promise<void> | null = null;
	#port = 0;

	constructor(target: (id: string) => BridgeTarget | null, pingMs = PING_MS) {
		this.#target = target;
		this.#pingMs = pingMs;
	}

	/** Safe to call again; a failed start can be retried. */
	start(): Promise<void> {
		this.#ready ??= new Promise<void>((resolve, reject) => {
			const server = createServer((req, res) => void this.#answer(req, res).catch(() => res.destroy()));
			server.once("error", (cause) => {
				this.#ready = null;
				reject(cause);
			});
			server.listen(0, "127.0.0.1", () => {
				this.#port = (server.address() as AddressInfo).port;
				resolve();
			});
			this.#server = server;
		});
		return this.#ready;
	}

	/** Where Codex finds this provider; null until the server is up. */
	urlFor(id: string): string | null {
		return this.#port ? `http://127.0.0.1:${this.#port}/${id}` : null;
	}

	close(): void {
		this.#server?.close();
		this.#server?.closeAllConnections();
		this.#server = null;
		this.#ready = null;
		this.#port = 0;
	}

	#allowed(req: IncomingMessage): boolean {
		const given = Buffer.from(req.headers.authorization ?? "");
		const wanted = Buffer.from(`Bearer ${this.token}`);
		return given.length === wanted.length && timingSafeEqual(given, wanted);
	}

	async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
		if (!this.#allowed(req)) return refuse(res, 401, "Not allowed.");
		const id = /^\/([a-z0-9-]+)\/responses$/.exec(req.url ?? "")?.[1];
		if (req.method !== "POST" || !id) return refuse(res, 404, "Not found.");
		const target = this.#target(id);
		if (!target) return refuse(res, 404, "That provider is no longer in Settings → Local & API models.");
		const body = parse((await readAll(req, MAX_BODY)) ?? "");
		if (typeof body !== "object" || body === null || Array.isArray(body)) return refuse(res, 400, "Bad request.");

		// Codex hanging up (a stopped turn) stops the model too.
		const gone = new AbortController();
		res.on("close", () => gone.abort());

		const chat = toChatRequest(body as Record<string, unknown>, { signatures: target.signatures });
		let sent = JSON.stringify(chat.body);
		let upstream: IncomingMessage;
		try {
			upstream = await post(target, sent, gone.signal);
			let error = await refusal(upstream);
			// A few servers refuse the request for a token count; the chat works without it.
			if (error?.includes("stream_options")) {
				const { stream_options: _dropped, ...plain } = chat.body;
				sent = JSON.stringify(plain);
				upstream = await post(target, sent, gone.signal);
				error = await refusal(upstream);
			}
			const status = upstream.statusCode ?? 502;
			if (error !== null) return refuse(res, status, withoutKey(errorText(parse(error)) || error.slice(0, 500) || `The server answered ${status}.`, target.key));
			// Following a redirect could carry the key to another server.
			if (status >= 300) {
				upstream.destroy();
				return refuse(res, 502, "The server redirected to another address. Check the provider's address in Settings → Local & API models.");
			}
		} catch {
			return refuse(res, 502, `No answer from ${target.baseUrl}. Is the server running?`);
		}
		await this.#relay(upstream, res, chat.tools, sent.length, target.key);
	}

	async #relay(upstream: IncomingMessage, res: ServerResponse, tools: ChatRequest["tools"], asked: number, key: string | null): Promise<void> {
		res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
		const send = (event: Record<string, unknown>): void => void res.write(`event: ${String(event["type"])}\ndata: ${withoutKey(JSON.stringify(event), key)}\n\n`);
		const answer = new ChatAnswer(send, tools, asked, randomUUID);
		const ping = setInterval(() => send({ type: "response.in_progress" }), this.#pingMs);
		try {
			if (/json/i.test(upstream.headers["content-type"] ?? "")) answer.chunk(parse((await readAll(upstream, MAX_BODY)) ?? ""));
			else {
				await readEvents(upstream, (data) => {
					if (data === "[DONE]") answer.end();
					else answer.chunk(parse(data));
					return answer.over;
				});
			}
			// It closed without saying it was done: fine once something came, else worth another try.
			if (!answer.empty || answer.finished) answer.end();
			else answer.fail("The server closed the connection without an answer.");
			res.end();
		} catch {
			// Cut off halfway. If the model had finished nothing is lost; otherwise Codex sees the break and retries.
			if (answer.finished) answer.end();
			if (answer.over) res.end();
			else res.destroy();
		} finally {
			clearInterval(ping);
			upstream.destroy();
		}
	}
}

function post(target: BridgeTarget, body: string, signal: AbortSignal): Promise<IncomingMessage> {
	const url = new URL(`${target.baseUrl}/chat/completions`);
	return new Promise((resolve, reject) => {
		// Not fetch: it gives up after five minutes without an answer, and a big prompt on a slow PC takes longer.
		const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(
			url,
			{
				method: "POST",
				signal,
				headers: {
					"Content-Type": "application/json",
					"Content-Length": Buffer.byteLength(body),
					Accept: "text/event-stream, application/json",
					...(target.key ? { Authorization: `Bearer ${target.key}` } : {}),
				},
			},
			resolve,
		);
		req.on("error", reject);
		req.end(body);
	});
}

/** What a server that refused the request said; null when it accepted. */
async function refusal(answer: IncomingMessage): Promise<string | null> {
	return (answer.statusCode ?? 502) >= 400 ? ((await readAll(answer, MAX_ERROR)) ?? "") : null;
}

/** The whole body as text; null when it is larger than `max`. */
async function readAll(stream: IncomingMessage, max: number): Promise<string | null> {
	const parts: Buffer[] = [];
	let size = 0;
	for await (const part of stream) {
		size += (part as Buffer).length;
		if (size > max) return null;
		parts.push(part as Buffer);
	}
	return Buffer.concat(parts).toString("utf8");
}

/** Every `data:` line of an event stream, until `each` returns true or it ends. */
async function readEvents(stream: IncomingMessage, each: (data: string) => boolean): Promise<void> {
	stream.setEncoding("utf8");
	let rest = "";
	const line = (raw: string): boolean => raw.startsWith("data:") && each(raw.slice(5).trim());
	for await (const part of stream) {
		const lines = (rest + String(part)).split("\n");
		rest = lines.pop() ?? "";
		for (const l of lines) if (line(l)) return;
	}
	line(rest);
}

function parse(raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

const withoutKey = (said: string, key: string | null): string => (key && key.length >= 8 ? said.replaceAll(key, "•••") : said);

function refuse(res: ServerResponse, status: number, message: string): void {
	if (res.destroyed) return;
	res.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
	res.end(JSON.stringify({ error: { message, type: "invalid_request_error" } }));
}
