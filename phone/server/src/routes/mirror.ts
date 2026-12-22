import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import {
	isMirrorChatId,
	isMirrorCommandId,
	MIRROR_CODEX_NO_IMAGES,
	MIRROR_FEATURE_ACKS,
	MIRROR_FEATURE_IMAGES,
	MIRROR_FEATURES_HEADER,
	MIRROR_NOT_DELIVERED,
	MIRROR_PC_NO_IMAGES,
	mirrorFeatures,
	MIRROR_TOKEN_HEADER,
	parseMirrorCommand,
	parseMirrorUpdate,
	type MirrorSnapshot,
	type MirrorUpdate,
} from "../../../../src/shared/mirror.ts";
import { HttpError, readJsonBody, type Route, type RouteResult } from "../http.ts";
import type { MirrorHub } from "../mirror/hub.ts";

/**
 * Phone mirror API.
 *
 * The PC side (`/api/mirror/pc/...`) needs the PC's token on top of the
 * tailnet identity every request already carries: the relay can make the PC
 * act, so knowing the owner's tailnet login is not enough. The token is read from
 * `secretsDir/mirror-token` on each request, so setting it up needs no restart;
 * without the file the PC side answers 503.
 *
 * The phone side (`/api/mirror`, `/api/mirror/chats/:id/...`) reads the PC's
 * chats and passes on three commands: send, stop, approve. Nothing here can
 * change a chat's permissions, model, workspace or settings. A message may
 * carry pictures (checked here with the PC composer's own rules, then again on
 * the PC), but only to a PC that said it takes them, and never to Codex.
 */

type Deps = {
	readonly hub: MirrorHub;
	readonly secretsDir: string;
	readonly heartbeatMs?: number;
	/** How long a phone command waits for the PC's acknowledgement (MIRROR_ACK_MS). */
	readonly ackMs?: number;
};

const PATH = /^\/api\/mirror(?:\/pc\/(commands|sync|updates|presence|ack)|\/chats\/([^/]+)(?:\/(events|messages|stop|approve))?)?$/;
/** The phone's Agents tab: the PC's agent tree, compact. */
const AGENTS_PATH = "/api/mirror/agents";
const HEARTBEAT_MS = 25_000;
/** A full sync carries every chat's cards, tool output included. */
const MAX_SYNC_BYTES = 30_000_000;
const MAX_UPDATES_BYTES = 8_000_000;
/** A message with pictures: five at the API's 5 MB each, plus their thumbnails (same cap as the phone's own chats). */
const MAX_MESSAGE_BYTES = 28_000_000;
const OFFLINE = "The PC is not connected. Open TeezOS on the PC with Phone mirror on.";

const NOT_FOUND: RouteResult = { status: 404, body: { error: "not found" } };
const METHOD_NOT_ALLOWED: RouteResult = { status: 405, body: { error: "method not allowed" } };
const SSE_HEADERS = { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" } as const;

const record = (body: unknown): Record<string, unknown> => (typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {});

function readToken(secretsDir: string): string | null {
	try {
		const token = readFileSync(path.join(secretsDir, "mirror-token"), "utf8").trim();
		return token.length >= 32 ? token : null;
	} catch {
		return null;
	}
}

/** Why the PC side refuses this request, or null when the token matches. */
function pcRefusal(req: IncomingMessage, secretsDir: string): RouteResult | null {
	const expected = readToken(secretsDir);
	if (!expected) return { status: 503, body: { error: "Phone mirror is not set up on the server (no mirror-token)." } };
	const given = req.headers[MIRROR_TOKEN_HEADER];
	if (typeof given !== "string") return { status: 401, body: { error: "missing token" } };
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return { status: 401, body: { error: "wrong token" } };
	return null;
}

/** At most this many ids in one acknowledgement. */
const MAX_ACKS = 100;

function away(body: Record<string, unknown>): boolean | null {
	return typeof body["away"] === "boolean" ? body["away"] : null;
}

function pcRoute(deps: Deps, action: string, req: IncomingMessage): Promise<RouteResult> | RouteResult {
	const { hub } = deps;
	if (action === "commands") {
		if (req.method !== "GET") return METHOD_NOT_ALLOWED;
		const features = mirrorFeatures(req.headers[MIRROR_FEATURES_HEADER]);
		return {
			status: 200,
			// This server takes acknowledgements: a PC only sends them when it sees this.
			headers: { ...SSE_HEADERS, [MIRROR_FEATURES_HEADER]: MIRROR_FEATURE_ACKS },
			stream: (res: ServerResponse) =>
				new Promise<void>((resolve) => {
					res.write(": connected\n\n");
					const disconnect = hub.connectPc({
						send: (command) => res.write(`data: ${JSON.stringify(command)}\n\n`),
						close: () => res.end(),
						images: features.has(MIRROR_FEATURE_IMAGES),
						acks: features.has(MIRROR_FEATURE_ACKS),
					});
					const beat = setInterval(() => res.write(": ping\n\n"), deps.heartbeatMs ?? HEARTBEAT_MS);
					res.on("close", () => {
						clearInterval(beat);
						disconnect();
						resolve();
					});
				}),
		};
	}
	if (req.method !== "POST") return METHOD_NOT_ALLOWED;
	return (async (): Promise<RouteResult> => {
		switch (action) {
			case "sync": {
				const body = record(await readJsonBody(req, MAX_SYNC_BYTES));
				if (!Array.isArray(body["chats"])) throw new HttpError(400, "chats is required");
				const snapshots: MirrorSnapshot[] = [];
				for (const chat of body["chats"]) {
					const parsed = parseMirrorUpdate({ type: "open", chat });
					if (parsed?.type === "open") snapshots.push(parsed.chat);
				}
				hub.sync(snapshots, away(body) ?? undefined);
				return { status: 200, body: { chats: snapshots.length } };
			}
			case "updates": {
				const body = record(await readJsonBody(req, MAX_UPDATES_BYTES));
				if (!Array.isArray(body["updates"])) throw new HttpError(400, "updates is required");
				const updates = body["updates"].map(parseMirrorUpdate).filter((u): u is MirrorUpdate => u !== null);
				const isAway = away(body);
				if (isAway !== null) hub.setAway(isAway);
				hub.apply(updates);
				return { status: 200, body: { applied: updates.length } };
			}
			case "ack": {
				const ids = record(await readJsonBody(req))["ids"];
				if (!Array.isArray(ids)) throw new HttpError(400, "ids is required");
				hub.ack(ids.slice(0, MAX_ACKS).filter(isMirrorCommandId));
				return { status: 200, body: {} };
			}
			case "presence": {
				const isAway = away(record(await readJsonBody(req)));
				if (isAway === null) throw new HttpError(400, "away must be true or false");
				hub.setAway(isAway);
				return { status: 200, body: {} };
			}
			default:
				return NOT_FOUND;
		}
	})();
}

export function createMirrorRoute(deps: Deps): Route {
	const { hub } = deps;
	return async (req, url) => {
		if (url.pathname === AGENTS_PATH) return req.method === "GET" ? { status: 200, body: hub.agents() } : METHOD_NOT_ALLOWED;
		const match = PATH.exec(url.pathname);
		if (!match) return null;
		const [, pcAction, chatId, action] = match;

		if (pcAction !== undefined) {
			const refusal = pcRefusal(req, deps.secretsDir);
			if (refusal) return refusal;
			return pcRoute(deps, pcAction, req);
		}

		if (chatId === undefined) return req.method === "GET" ? { status: 200, body: hub.list() } : METHOD_NOT_ALLOWED;
		if (!isMirrorChatId(chatId) || !hub.has(chatId)) return NOT_FOUND;

		if (action === undefined) return req.method === "GET" ? { status: 200, body: hub.get(chatId) } : METHOD_NOT_ALLOWED;
		if (action === "events") {
			if (req.method !== "GET") return METHOD_NOT_ALLOWED;
			return {
				status: 200,
				headers: SSE_HEADERS,
				stream: (res: ServerResponse) =>
					new Promise<void>((resolve) => {
						res.write(": connected\n\n");
						const unsubscribe = hub.subscribe(chatId, (event) => res.write(`data: ${JSON.stringify(event)}\n\n`));
						const beat = setInterval(() => res.write(": ping\n\n"), deps.heartbeatMs ?? HEARTBEAT_MS);
						res.on("close", () => {
							clearInterval(beat);
							unsubscribe();
							resolve();
						});
					}),
			};
		}
		if (req.method !== "POST") return METHOD_NOT_ALLOWED;

		const body = record(await readJsonBody(req, action === "messages" ? MAX_MESSAGE_BYTES : undefined));
		const pictures = action === "messages" && Array.isArray(body["images"]) && body["images"].length > 0;
		if (pictures) {
			if (hub.agentOf(chatId) === "codex") return { status: 400, body: { error: MIRROR_CODEX_NO_IMAGES } };
			if (!hub.connected) return { status: 409, body: { error: OFFLINE } };
			if (!hub.acceptsImages) return { status: 409, body: { error: MIRROR_PC_NO_IMAGES } };
		}
		// The phone's own id when it sent one, so a retry of the same message is recognised by the PC and not acted on twice.
		const id = isMirrorCommandId(body["id"]) ? body["id"] : randomUUID();
		const raw =
			action === "messages"
				? { id, type: "send", chatId, text: body["text"], ...(pictures ? { images: body["images"], thumbs: body["thumbs"] } : {}) }
				: action === "stop"
					? { id, type: "stop", chatId }
					: { id, type: "approve", chatId, requestId: body["requestId"], decision: body["decision"], updatedInput: body["updatedInput"] };
		const command = parseMirrorCommand(raw);
		if (!command) {
			const why = pictures
				? "Images must be PNG, JPEG, GIF or WebP, at most 5 of them and under 5 MB each once encoded (text at most 20000 characters)."
				: "text is required (at most 20000 characters)";
			throw new HttpError(400, action === "messages" ? why : "not a valid request");
		}
		switch (await hub.deliver(command, deps.ackMs)) {
			case "offline":
				return { status: 409, body: { error: OFFLINE } };
			case "acked":
				return { status: 200, body: { id, delivered: true } };
			case "sent":
				// A PC that never confirms: as before, nobody knows whether it arrived.
				return { status: 202, body: { id, delivered: null } };
			case "unconfirmed":
				return { status: 504, body: { error: MIRROR_NOT_DELIVERED, id, delivered: false } };
		}
	};
}
