import type { ContextUse, UiEvent } from "../claude/events.ts";

/**
 * Codex app-server notifications → the chat's events (the same ones Claude
 * and Antigravity produce). Field names follow the generated protocol types in
 * ./protocol/v2 and the recordings in ./__fixtures__. Anything unknown or
 * malformed converts to nothing: a newer Codex adding notifications must not
 * break a chat.
 */

type Bag = Record<string, unknown>;

function isBag(value: unknown): value is Bag {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function num(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A file change as an Edit tool's input: the first path for the card's title, every path, and Codex's diff. */
export function fileChangeInput(changes: unknown): Record<string, unknown> | null {
	if (!Array.isArray(changes)) return null;
	const files = changes.filter(isBag).map((change) => ({ path: str(change["path"]), diff: str(change["diff"]) })).filter((c) => c.path);
	if (files.length === 0) return null;
	if (files.length === 1) return { file_path: files[0]!.path, diff: files[0]!.diff };
	return {
		file_path: `${files.length} files`,
		files: files.map((f) => f.path),
		diff: files.map((f) => `--- ${f.path}\n${f.diff}`).join("\n"),
	};
}

export class CodexEventConverter {
	readonly #sessionId: () => string;
	readonly #now: () => number;
	#turnStartedAt = 0;
	#lastText = "";
	#context: ContextUse | null = null;
	/** Messages already shown through deltas, so their completion is not shown again. */
	readonly #streamedItems = new Set<string>();
	#lastStreamedItem: string | null = null;

	constructor(sessionId: () => string, now: () => number = Date.now) {
		this.#sessionId = sessionId;
		this.#now = now;
	}

	// A collaboration call can finish long before the thread it spawned.
	readonly #earlyEnds = new Map<string, Bag>();
	readonly #starts = new Map<string, string>();
	/** The model and effort each worker was created with, once told. */
	readonly #runsOn = new Map<string, string>();
	readonly #workers = new Map<string, "running" | "done" | "failed" | "cancelled">();

	#worker(id: string, status: string, item: Bag, sessionId: string): UiEvent[] {
		if (!id || id === sessionId) return [];
		const state = status === "started" || status === "pendingInit" || status === "running" ? "running"
			: status === "completed" ? "done"
			: status === "interrupted" || status === "shutdown" ? "cancelled"
			: status === "errored" || status === "failed" || status === "notFound" ? "failed" : null;
		const previous = this.#workers.get(id);
		const toolUseId = "codex:" + id;
		const events: UiEvent[] = [];
		// Its creation settles what it runs on, and can be told after the call that asked for it.
		const model = str(item["model"]);
		const effort = str(item["reasoningEffort"]);
		const runsOn = `${model} ${effort}`;
		if (item["type"] === "subAgentActivity" && (model || effort) && this.#runsOn.get(id) !== runsOn) {
			this.#runsOn.set(id, runsOn);
			if (previous && model) events.push({ kind: "subagent-text", sessionId, parentToolUseId: toolUseId, text: "", model });
			if (previous && effort) events.push({ kind: "agent-effort", sessionId, parentToolUseId: toolUseId, effort });
		}
		if (state === "running" && previous) {
			// Poll snapshots can lag behind a terminal notification. Only a new start can reopen it.
			if (status !== "started" || !str(item["id"]) || this.#starts.get(id) === item["id"]) return events;
		}
		if (status === "started") this.#starts.set(id, str(item["id"]));
		if (!state || previous === state || (previous !== "running" && state !== "running")) return events;
		this.#workers.set(id, state);
		if (!previous) {
			const description = str(item["agentPath"]) || str(item["prompt"]).slice(0, 100) || "Codex agent";
			events.push({ kind: "tool-start", sessionId, toolUseId, name: "Agent", input: { description, model: str(item["model"]), effort: str(item["reasoningEffort"]) }, parentToolUseId: null });
		}
		const durationMs = num(item["durationMs"]);
		events.push({ kind: "task-state", sessionId, toolUseId, state, ...(durationMs !== null && durationMs >= 0 ? { durationMs } : {}) });
		const early = this.#earlyEnds.get(id);
		if (early && state === "running") {
			this.#earlyEnds.delete(id);
			events.push(...this.#worker(id, str(early["status"]), early, sessionId));
		}
		return events;
	}

	/** Codex is gone and its agents with it: each one that had not ended was cancelled. */
	endWorkers(): UiEvent[] {
		const sessionId = this.#sessionId();
		const ended: UiEvent[] = [];
		for (const [id, state] of this.#workers) {
			if (state !== "running") continue;
			this.#workers.set(id, "cancelled");
			ended.push({ kind: "task-state", sessionId, toolUseId: "codex:" + id, state: "cancelled" });
		}
		return ended;
	}

	/** Zero or more chat events for one notification; unknown methods give []. */
	convert(method: string, params: unknown): UiEvent[] {
		if (!isBag(params)) return [];
		const sessionId = this.#sessionId();
		const thread = str(params["threadId"]);
		if (thread && thread !== sessionId) {
			if (!this.#workers.has(thread)) {
				if (method === "turn/completed" && isBag(params["turn"])) {
					const turn = params["turn"];
					if (this.#earlyEnds.size >= 64) this.#earlyEnds.delete(this.#earlyEnds.keys().next().value!);
					this.#earlyEnds.set(thread, { status: turn["status"], durationMs: turn["durationMs"] });
				}
				return [];
			}
			if (method === "item/started" || method === "item/completed") {
				const steps = method === "item/started" ? this.#itemStarted(params["item"], sessionId)
					: isBag(params["item"]) && params["item"]["type"] !== "agentMessage" ? this.#itemCompleted(params["item"], sessionId) : [];
				return steps.flatMap(e => e.kind === "tool-start" || e.kind === "tool-end" ? [{ ...e, parentToolUseId: "codex:" + thread }] : []);
			}
			const turn = params["turn"];
			return method === "turn/completed" && isBag(turn) ? this.#worker(thread, str(turn["status"]), turn, sessionId) : [];
		}
		const item = params["item"];
		if (isBag(item) && (method === "item/started" || method === "item/completed")) {
			if (item["type"] === "subAgentActivity") {
				return this.#worker(str(item["agentThreadId"]), str(item["kind"]), item, sessionId);
			}
			if (item["type"] === "collabAgentToolCall" && method === "item/completed") {
				const events: UiEvent[] = [];
				const ids = item["receiverThreadIds"];
				if (item["tool"] === "spawnAgent" && item["status"] === "completed" && Array.isArray(ids)) {
					for (const id of ids) if (!this.#workers.has(str(id))) events.push(...this.#worker(str(id), "started", item, sessionId));
				}
				const states = item["agentsStates"];
				if (isBag(states)) for (const [id, value] of Object.entries(states)) {
					if (isBag(value)) events.push(...this.#worker(id, str(value["status"]), item, sessionId));
				}
				return events;
			}
		}
		switch (method) {
			case "turn/started":
				this.#turnStartedAt = this.#now();
				this.#lastText = "";
				this.#streamedItems.clear();
				this.#lastStreamedItem = null;
				return [];
			case "item/agentMessage/delta": {
				const delta = str(params["delta"]);
				if (!delta) return [];
				const itemId = str(params["itemId"]);
				// A second message in the same turn would otherwise run on from the first.
				const gap = this.#lastStreamedItem !== null && this.#lastStreamedItem !== itemId ? "\n\n" : "";
				this.#lastStreamedItem = itemId;
				this.#streamedItems.add(itemId);
				return [{ kind: "text-delta", sessionId, text: gap + delta }];
			}
			case "item/started":
				return this.#itemStarted(params["item"], sessionId);
			case "item/completed":
				return this.#itemCompleted(params["item"], sessionId);
			case "thread/tokenUsage/updated":
				this.#context = this.#contextOf(params["tokenUsage"]);
				return [];
			case "turn/completed":
				return this.#turnCompleted(params["turn"], sessionId);
			case "error": {
				if (params["willRetry"] === true) return [];
				const error = params["error"];
				return [{ kind: "run-error", sessionId, reason: "codex-error", message: isBag(error) ? str(error["message"]) || "Codex reported an error." : "Codex reported an error." }];
			}
			case "account/rateLimits/updated":
				return this.#rateLimit(params["rateLimits"], sessionId);
			default:
				return [];
		}
	}

	#itemStarted(item: unknown, sessionId: string): UiEvent[] {
		if (!isBag(item)) return [];
		const id = str(item["id"]);
		if (!id) return [];
		if (item["type"] === "sleep") {
			return [{ kind: "tool-start", sessionId, toolUseId: id, name: "Sleep", input: { durationMs: item["durationMs"] }, parentToolUseId: null }];
		}
		if (item["type"] === "commandExecution") {
			return [{ kind: "tool-start", sessionId, toolUseId: id, name: "Bash", input: { command: str(item["command"]), cwd: str(item["cwd"]) }, parentToolUseId: null }];
		}
		if (item["type"] === "fileChange") {
			const input = fileChangeInput(item["changes"]);
			return input ? [{ kind: "tool-start", sessionId, toolUseId: id, name: "Edit", input, parentToolUseId: null }] : [];
		}
		return [];
	}

	#itemCompleted(item: unknown, sessionId: string): UiEvent[] {
		if (!isBag(item)) return [];
		const id = str(item["id"]);
		if (item["type"] === "agentMessage") {
			const text = str(item["text"]);
			const streamed = this.#streamedItems.delete(id) || this.#streamedItems.delete("");
			if (!text) return [];
			this.#lastText = text;
			return streamed ? [] : [{ kind: "text", sessionId, text }];
		}
		if (id && item["type"] === "sleep") return [{ kind: "tool-end", sessionId, toolUseId: id, isError: false, content: "", parentToolUseId: null }];
		if (!id || (item["type"] !== "commandExecution" && item["type"] !== "fileChange")) return [];
		const status = str(item["status"]);
		const isError = status !== "completed";
		const output = str(item["aggregatedOutput"]);
		const content = status === "declined" ? "Declined: it did not run." : output || (isError ? `Ended: ${status || "unknown"}` : "");
		return [{ kind: "tool-end", sessionId, toolUseId: id, isError, content, parentToolUseId: null }];
	}

	#turnCompleted(turn: unknown, sessionId: string): UiEvent[] {
		if (!isBag(turn)) return [];
		const durationMs = num(turn["durationMs"]) ?? Math.max(0, this.#now() - this.#turnStartedAt);
		switch (turn["status"]) {
			case "completed":
				return [{ kind: "turn-end", sessionId, ok: true, text: this.#lastText, durationMs, numTurns: 1, costUsd: 0, context: this.#context }];
			case "interrupted":
				return [{ kind: "turn-cancelled", sessionId, durationMs }];
			case "failed": {
				const error = turn["error"];
				return [{ kind: "run-error", sessionId, reason: "codex-turn-failed", message: isBag(error) ? str(error["message"]) || "The turn failed." : "The turn failed." }];
			}
			default:
				return [];
		}
	}

	/** The context in use after the last request: that request's input tokens, against the model's window. */
	#contextOf(usage: unknown): ContextUse | null {
		if (!isBag(usage) || !isBag(usage["last"])) return null;
		const used = num(usage["last"]["inputTokens"]);
		const window = num(usage["modelContextWindow"]);
		return used !== null && window !== null && window > 0 ? { used, window } : null;
	}

	/** Only the cap being reached is an event; Codex also sends its usage after every turn. */
	#rateLimit(snapshot: unknown, sessionId: string): UiEvent[] {
		if (!isBag(snapshot)) return [];
		const primary = isBag(snapshot["primary"]) ? snapshot["primary"] : null;
		const reached = snapshot["rateLimitReachedType"] != null || (primary !== null && (num(primary["usedPercent"]) ?? 0) >= 100);
		if (!reached) return [];
		return [{ kind: "rate-limit", sessionId, status: "rejected", window: str(snapshot["limitId"]) || "codex", resetsAt: (primary && num(primary["resetsAt"])) || 0 }];
	}
}
