import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WAIT_DEFAULT_S, WAIT_MAX_S, argsToCall, formatManifest, formatWorker, formatWorkers, parseSpawn } from "../../shared/orchestrator.ts";
import type { Orchestrator, Result } from "./service.ts";

/**
 * What the `teezos` command talks to: HTTP on 127.0.0.1 only, on a port picked
 * at start. Every request carries a Lead's token (`Authorization: Bearer`);
 * without one nothing is answered. A browser page cannot call it: there are no
 * CORS headers (so a cross-site request with that header is refused before it
 * is sent), and the Host must be the loopback address it listens on.
 *
 * Answers are JSON `{ text }`, already worded for the Lead to read, or
 * `{ error }` with a status that is not 200.
 */

const MAX_BODY = 64 * 1024;

type Reply = { readonly status: number; readonly body: { readonly text?: string; readonly error?: string; readonly failed?: boolean } };

const text = (value: string): Reply => ({ status: 200, body: { text: value } });
const error = (status: number, message: string): Reply => ({ status, body: { error: message } });
const fromResult = <T>(result: Result<T>, render: (value: T) => string): Reply => (result.ok ? text(render(result.value)) : error(result.status, result.error));

function readBody(req: IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BODY) {
				reject(new Error("too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (chunks.length === 0) return resolve({});
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch {
				reject(new Error("bad json"));
			}
		});
		req.on("error", reject);
	});
}

const WORKER = /^[\w-]{1,80}$/;

/** Routes one request for a known Lead. Exported for tests. */
export async function route(
	orchestrator: Orchestrator,
	lead: string,
	method: string,
	path: string,
	body: unknown,
	signal?: AbortSignal,
): Promise<Reply> {
	const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
	// The arguments as typed: the command (and an Antigravity Lead's PowerShell line) send these.
	if (method === "POST" && path === "/run") {
		const args = b["args"];
		const list = typeof args === "string" ? [args] : Array.isArray(args) && args.every((x) => typeof x === "string") ? (args as string[]) : null;
		if (!list || list.length === 0) return error(400, "run needs args: a list of teezos arguments.");
		const call = argsToCall(list);
		// Always 200, the failure in the body: Windows PowerShell 5.1 drops an error response's body.
		if ("error" in call) return { status: 200, body: { text: `teezos: ${call.error}`, failed: true } };
		const reply = await route(orchestrator, lead, call.method, call.path, call.body ?? {}, signal);
		return reply.status === 200 ? reply : { status: 200, body: { text: `teezos: ${reply.body.error ?? "failed"}`, failed: true } };
	}
	if (method === "GET" && path === "/status") return text(formatManifest(await orchestrator.status(lead)));
	if (method === "GET" && path === "/worktrees") return fromResult(await orchestrator.worktrees(lead), (v) => v);
	if (method === "GET" && path === "/workers") {
		const workers = orchestrator.list(lead);
		return text(workers.length > 0 ? formatWorkers(workers) : "Workers: none open.");
	}
	if (method === "POST" && path === "/workers") {
		const request = parseSpawn(body);
		if (!request) return error(400, 'spawn needs --agent claude|codex|agy and a task: teezos spawn --agent claude "task"');
		return fromResult(await orchestrator.spawn(lead, request), (w) => `Started ${w.id}. It is open as a tab; teezos wait ${w.id} for its reply.\n${formatWorker(w)}`);
	}
	if (method === "POST" && path === "/wait") {
		const ids = Array.isArray(b["ids"]) ? b["ids"].filter((x): x is string => typeof x === "string" && WORKER.test(x)) : [];
		const seconds = typeof b["timeout"] === "number" && Number.isFinite(b["timeout"]) ? Math.min(WAIT_MAX_S, Math.max(1, b["timeout"])) : WAIT_DEFAULT_S;
		const result = await orchestrator.wait(lead, ids, seconds * 1000, signal);
		return fromResult(result, (workers) => (workers.length > 0 ? formatWorkers(workers) : "Workers: none open."));
	}
	const match = /^\/workers\/([\w-]{1,80})(?:\/(message|stop|close|diff|merge))?$/.exec(path);
	if (match) {
		const id = match[1] as string;
		const action = match[2];
		if (method === "GET" && !action) return fromResult(orchestrator.read(lead, id), (w) => formatWorker(w, true));
		if (method === "GET" && action === "diff") return fromResult(await orchestrator.diff(lead, id), (v) => v);
		if (method === "POST" && action === "merge") {
			const msg = typeof b["message"] === "string" && b["message"].trim() ? b["message"].trim() : undefined;
			return fromResult(await orchestrator.merge(lead, id, msg), (v) => v);
		}
		if (method === "POST" && action === "message") {
			const message = b["text"];
			if (typeof message !== "string" || !message.trim() || message.length > 20_000) return error(400, 'send needs a message: teezos send ID "message"');
			return fromResult(await orchestrator.message(lead, id, message.trim()), (w) => `Sent to ${w.id}. teezos wait ${w.id} for its reply.`);
		}
		if (method === "POST" && action === "stop") return fromResult(orchestrator.stop(lead, id), (w) => `Stopped ${w.id}'s turn. Its tab stays open.`);
		if (method === "POST" && action === "close") return fromResult(orchestrator.close(lead, id), (w) => `Closed ${w.id}.`);
	}
	return error(404, "Unknown command. teezos help lists them.");
}

export type OrchestratorServer = { readonly url: string; readonly close: () => void };

/** The connections, as the server needs them (ConnectionManager, or a fake in tests). */
export type ConnectionsApi = {
	readonly toolsList: () => { readonly text: string; readonly failed: boolean };
	readonly has: (id: string) => boolean;
	readonly run: (id: string, rest: readonly string[]) => Promise<{ readonly text: string; readonly failed: boolean }>;
};

/** `teezos tools` and `teezos <connection> …`, which any chat may run; null when the args are not one of those. */
async function routeConnections(connections: ConnectionsApi | undefined, body: unknown): Promise<Reply | null> {
	const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
	const args = Array.isArray(b["args"]) && b["args"].every((x) => typeof x === "string") ? (b["args"] as string[]) : typeof b["args"] === "string" ? [b["args"]] : null;
	const first = args?.[0];
	if (!args || !first) return null;
	if (first === "tools") return connections ? { status: 200, body: { text: connections.toolsList().text } } : { status: 200, body: { text: "No connections are on." } };
	if (!connections?.has(first)) return null;
	const answer = await connections.run(first, args.slice(1));
	return { status: 200, body: answer.failed ? { text: `teezos: ${answer.text}`, failed: true } : { text: answer.text } };
}

/** `teezos chat`: the chat in front of the user, as text, for the asking chat (which is left out). */
export type PeekApi = (askingChatId: string) => string;

/** Built-in TeezOS harness commands (`recall`, `skills`, `checkpoints`, `doctor`) callable from any chat. */
export type HarnessApi = {
	readonly recall: (chatId: string, rest: readonly string[]) => Promise<{ readonly text: string; readonly failed?: boolean }>;
	readonly skills: (chatId: string, rest: readonly string[]) => Promise<{ readonly text: string; readonly failed?: boolean }>;
	readonly checkpoints: (chatId: string, rest: readonly string[]) => Promise<{ readonly text: string; readonly failed?: boolean }>;
	readonly doctor: (chatId: string, rest: readonly string[]) => Promise<{ readonly text: string; readonly failed?: boolean }>;
};

async function routeHarness(harness: HarnessApi | undefined, chatId: string, body: unknown): Promise<Reply | null> {
	if (!harness) return null;
	const args = runArgs(body);
	const first = args?.[0];
	if (!args || !first) return null;
	const rest = args.slice(1);
	let out: { readonly text: string; readonly failed?: boolean } | null = null;
	if (first === "recall") out = await harness.recall(chatId, rest);
	else if (first === "skills") out = await harness.skills(chatId, rest);
	else if (first === "checkpoints") out = await harness.checkpoints(chatId, rest);
	else if (first === "doctor") out = await harness.doctor(chatId, rest);
	if (!out) return null;
	return { status: 200, body: out.failed ? { text: `teezos: ${out.text}`, failed: true } : { text: out.text } };
}

/** The arguments of a /run body, or null when there are none. */
function runArgs(body: unknown): string[] | null {
	const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
	return Array.isArray(b["args"]) && b["args"].every((x) => typeof x === "string") ? (b["args"] as string[]) : typeof b["args"] === "string" ? [b["args"]] : null;
}

export function startOrchestratorServer(
	orchestrator: Orchestrator,
	connections?: ConnectionsApi,
	peek?: PeekApi,
	harness?: HarnessApi,
): Promise<OrchestratorServer> {
	let port = 0;
	const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		const ac = new AbortController();
		res.on("close", () => {
			if (!res.writableEnded) ac.abort();
		});
		req.on("aborted", () => ac.abort());
		const send = (reply: Reply): void => {
			if (res.writableEnded || res.destroyed) return;
			const payload = JSON.stringify(reply.body);
			res.writeHead(reply.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
			res.end(payload);
		};
		if (req.headers.host !== `127.0.0.1:${port}`) return send(error(403, "Forbidden."));
		const auth = req.headers.authorization ?? "";
		const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
		const chat = token ? orchestrator.chatOf(token) : null;
		const lead = token ? orchestrator.leadOf(token) : null;
		if (!chat) return send(error(401, "This only works from a chat in TeezOS (no valid token)."));
		let body: unknown = {};
		if (req.method === "POST") {
			try {
				body = await readBody(req);
			} catch {
				return send(error(400, "The request body was not valid JSON (or over 64 KB)."));
			}
		}
		const path = (req.url ?? "/").split("?")[0] ?? "/";
		try {
			if (req.method === "POST" && path === "/run") {
				if (runArgs(body)?.[0] === "chat") {
					if (!peek || !orchestrator.canPeek(token)) return send({ status: 200, body: { text: "teezos: Only the TeezAI Helper and Teez Orchestrator chats can read the chat in front of the user.", failed: true } });
					return send(text(peek(chat)));
				}
				const answeredHarness = await routeHarness(harness, chat, body);
				if (answeredHarness) return send(answeredHarness);
				const answered = await routeConnections(connections, body);
				if (answered) return send(answered);
			}
			if (!lead) {
				const refusal = "Starting and steering workers only works in a Teez Orchestrator chat (set the chat's role to Orchestrator, left of the model picker). teezos tools lists the connections this chat can use.";
				return send(path === "/run" ? { status: 200, body: { text: `teezos: ${refusal}`, failed: true } } : error(403, refusal));
			}
			send(await route(orchestrator, lead, req.method ?? "GET", path, body, ac.signal));
		} catch (cause) {
			send(error(500, cause instanceof Error ? cause.message : "TeezOS could not do that."));
		}
	};
	const server: Server = createServer((req, res) => void handle(req, res));
	// `wait` may hold a request for minutes.
	server.requestTimeout = (WAIT_MAX_S + 30) * 1000;
	server.headersTimeout = 30_000;
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			port = (server.address() as AddressInfo).port;
			resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
		});
	});
}
