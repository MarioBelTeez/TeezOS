import {
	MIRROR_FEATURE_ACKS,
	MIRROR_FEATURE_IMAGES,
	MIRROR_FEATURES_HEADER,
	MIRROR_TOKEN_HEADER,
	mirrorFeatures,
	parseMirrorCommand,
	type MirrorCommand,
	type MirrorUpdate,
} from "../../shared/mirror.ts";
import type { MirrorBridge } from "./bridge.ts";

/**
 * Keeps the PC connected to the phone server while mirroring is on.
 *
 * The PC dials out (nothing listens on the PC): it opens the command stream,
 * sends every chat in full, then batches each change as it happens. Any
 * failure drops the connection and starts over with a fresh full sync, so the
 * server can never drift from the PC for longer than one reconnect. The
 * server pings every 25 s; silence for longer than STALE_MS counts as a drop.
 */

export type MirrorStatus = "off" | "connecting" | "connected" | "error";
export type MirrorState = { readonly status: MirrorStatus; readonly detail: string };

export type MirrorClientDeps = {
	readonly bridge: MirrorBridge;
	readonly url: string;
	readonly token: string;
	/** True when nobody is at the PC: the server only pushes to the phone then. */
	readonly isAway: () => boolean;
	readonly onState?: (state: MirrorState) => void;
	readonly fetch?: typeof fetch;
	readonly flushMs?: number;
	readonly presenceMs?: number;
	readonly staleMs?: number;
	readonly usageMs?: number;
	readonly delays?: readonly number[];
};

const FLUSH_MS = 150;
const PRESENCE_MS = 15_000;
const STALE_MS = 70_000;
/** How often the plan limits are re-read for the phone (the readers keep their own caches of a minute or two). */
const USAGE_MS = 90_000;
const DELAYS = [2000, 5000, 15_000, 30_000] as const;
/** Command ids remembered, so a retried command the PC already acted on is confirmed again, not run twice. */
const SEEN_IDS = 200;

/** Joins runs of streamed text for one chat into one event: a reply is hundreds of tiny deltas. */
export function coalesce(updates: readonly MirrorUpdate[]): MirrorUpdate[] {
	const out: MirrorUpdate[] = [];
	for (const update of updates) {
		const last = out.at(-1);
		if (
			last?.type === "event" &&
			update.type === "event" &&
			last.chatId === update.chatId &&
			last.event.kind === "text-delta" &&
			update.event.kind === "text-delta" &&
			last.event.sessionId === update.event.sessionId
		) {
			out[out.length - 1] = { ...update, event: { ...update.event, text: last.event.text + update.event.text } };
			continue;
		}
		out.push(update);
	}
	return out;
}

/** "Connection refused" reads better than Node's "fetch failed". */
function describe(error: unknown): string {
	if (error instanceof Error) {
		if (error.name === "AbortError") return "Lost the connection to the phone server.";
		const cause = (error as Error & { cause?: unknown }).cause;
		const code = cause && typeof cause === "object" && "code" in cause ? String((cause as { code: unknown }).code) : "";
		if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Cannot find the phone server. Is Tailscale on?";
		if (code === "ECONNREFUSED" || code === "ECONNRESET") return "The phone server did not answer.";
		return error.message;
	}
	return String(error);
}

export class MirrorClient {
	#state: MirrorState = { status: "off", detail: "" };
	#stopped = false;
	#abort: AbortController | null = null;
	#wake: (() => void) | null = null;
	readonly #fetch: typeof fetch;
	/** Ids of commands already acted on, oldest first; kept across reconnects (a retry can come after one). */
	readonly #seen = new Set<string>();

	constructor(readonly deps: MirrorClientDeps) {
		this.#fetch = deps.fetch ?? fetch;
	}

	get state(): MirrorState {
		return this.#state;
	}

	/** Runs until stop(); one client per time mirroring is turned on (a stopped client stays stopped). */
	start(): void {
		void this.#run();
	}

	stop(): void {
		this.#stopped = true;
		this.#abort?.abort();
		this.#wake?.();
		this.#set("off", "");
	}

	#set(status: MirrorStatus, detail: string): void {
		if (this.#state.status === status && this.#state.detail === detail) return;
		this.#state = { status, detail };
		this.deps.onState?.(this.#state);
	}

	#sleep(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const timer = setTimeout(done, ms);
			function done(): void {
				clearTimeout(timer);
				resolve();
			}
			this.#wake = done;
		});
	}

	async #post(path: string, body: unknown, signal: AbortSignal): Promise<void> {
		const res = await this.#fetch(`${this.deps.url}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", [MIRROR_TOKEN_HEADER]: this.deps.token },
			body: JSON.stringify(body),
			signal,
		});
		if (!res.ok) throw new Error(await this.#refusal(res));
	}

	async #refusal(res: Response): Promise<string> {
		if (res.status === 401) return "The phone server refused this PC's token. Set up Phone mirror again.";
		if (res.status === 503) return "Phone mirror is not set up on the phone server yet.";
		if (res.status === 403) return "The phone server refused this PC (not your tailnet login).";
		if (res.status === 404) return "The phone server is older than this TeezOS (no mirror). Update it.";
		return `The phone server answered ${res.status}.`;
	}

	async #run(): Promise<void> {
		const delays = this.deps.delays ?? DELAYS;
		let attempt = 0;
		while (!this.#stopped) {
			this.#set("connecting", "");
			try {
				await this.#session(() => (attempt = 0));
				if (this.#stopped) break;
				this.#set("error", "The phone server closed the connection.");
			} catch (error) {
				if (this.#stopped) break;
				this.#set("error", describe(error));
			}
			await this.#sleep(delays[Math.min(attempt, delays.length - 1)] ?? 30_000);
			attempt += 1;
		}
	}

	/** Acts on a command once; returns the id to acknowledge, or null (no id, or the chat is not open here). */
	#act(command: MirrorCommand): string | null {
		const { id } = command;
		if (id !== undefined && this.#seen.has(id)) return id;
		if (!this.deps.bridge.command(command)) return null;
		if (id === undefined) return null;
		this.#seen.add(id);
		if (this.#seen.size > SEEN_IDS) this.#seen.delete(this.#seen.values().next().value as string);
		return id;
	}

	/** One connection, from opening the stream to its end. Resolves when it closes, throws when it fails. */
	async #session(connected: () => void): Promise<void> {
		const abort = new AbortController();
		this.#abort = abort;
		const { signal } = abort;
		const res = await this.#fetch(`${this.deps.url}/api/mirror/pc/commands`, {
			// "images": this PC takes pictures sent from the phone (the server refuses them to a PC that does not say so).
			// "acks": this PC confirms each command it acts on.
			headers: { accept: "text/event-stream", [MIRROR_TOKEN_HEADER]: this.deps.token, [MIRROR_FEATURES_HEADER]: `${MIRROR_FEATURE_IMAGES},${MIRROR_FEATURE_ACKS}` },
			signal,
		});
		if (!res.ok || !res.body) throw new Error(res.ok ? "The phone server sent no stream." : await this.#refusal(res));
		// A server older than acknowledgements would answer them 404: only ack to one that says it takes them.
		const serverAcks = mirrorFeatures(res.headers.get(MIRROR_FEATURES_HEADER)).has(MIRROR_FEATURE_ACKS);

		// Subscribed and snapshotted in one step: a change after this point is queued, not in the snapshot, so nothing is applied twice.
		let queue: MirrorUpdate[] = [];
		const off = this.deps.bridge.onUpdate((update) => queue.push(update));
		const chats = this.deps.bridge.snapshots();
		queue.push(...this.deps.bridge.agentRuns());
		let away = this.deps.isAway();
		let lastHeard = Date.now();
		let sending = false;
		const timers: ReturnType<typeof setInterval>[] = [];
		const fail = (): void => abort.abort();

		try {
			await this.#post("/api/mirror/pc/sync", { chats, away }, signal);
			connected();
			this.#set("connected", "");

			timers.push(
				setInterval(() => {
					if (sending || queue.length === 0) return;
					const batch = coalesce(queue);
					queue = [];
					sending = true;
					this.#post("/api/mirror/pc/updates", { updates: batch, away }, signal)
						.catch(fail)
						.finally(() => (sending = false));
				}, this.deps.flushMs ?? FLUSH_MS),
			);
			// The plan limits for the phone's Agents tab: once on connect, then when they change.
			let usageSent = "";
			const sendUsage = (): void => {
				void this.deps.bridge.readUsage().then((usage) => {
					if (!usage || signal.aborted) return;
					// "at" changes on every read; only the figures count as a change.
					const key = JSON.stringify(usage.providers);
					if (key === usageSent) return;
					usageSent = key;
					queue.push({ type: "usage", usage });
				});
			};
			sendUsage();
			timers.push(setInterval(sendUsage, this.deps.usageMs ?? USAGE_MS));
			timers.push(
				setInterval(() => {
					if (Date.now() - lastHeard > (this.deps.staleMs ?? STALE_MS)) return fail();
					const now = this.deps.isAway();
					if (now === away) return;
					away = now;
					this.#post("/api/mirror/pc/presence", { away }, signal).catch(fail);
				}, this.deps.presenceMs ?? PRESENCE_MS),
			);

			const reader = res.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			// Where the next search for a frame's end starts: a message with pictures is one frame of many MB, arriving in small chunks.
			let searched = 0;
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				lastHeard = Date.now();
				buffer += decoder.decode(value, { stream: true });
				for (let end = buffer.indexOf("\n\n", searched); end >= 0; end = buffer.indexOf("\n\n")) {
					const frame = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					searched = 0;
					for (const line of frame.split("\n")) {
						if (!line.startsWith("data: ")) continue;
						let parsed: unknown;
						try {
							parsed = JSON.parse(line.slice(6));
						} catch {
							continue;
						}
						const command = parseMirrorCommand(parsed);
						if (!command) continue;
						const acked = this.#act(command);
						if (acked && serverAcks) this.#post("/api/mirror/pc/ack", { ids: [acked] }, signal).catch(fail);
					}
				}
				searched = Math.max(0, buffer.length - 1);
			}
		} finally {
			off();
			for (const timer of timers) clearInterval(timer);
			abort.abort();
		}
	}
}
