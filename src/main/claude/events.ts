/**
 * Convert Claude Code's SDK messages into the small set of events the UI draws.
 *
 * The renderer never sees a raw SDK message. Three reasons this layer exists:
 *
 *  - **Noise.** A run on this machine emits ~30KB of `hook_started` /
 *    `hook_response` before the first real message, plus envelope events
 *    (`message_start`, `content_block_start/stop`, `message_delta`,
 *    `system:status`) that carry nothing a card needs.
 *  - **Double text.** With `includePartialMessages` the same sentence arrives
 *    twice: once as `content_block_delta`s, then again as a complete
 *    `assistant` message. Rendering both prints it twice.
 *  - **Forward compatibility.** Unknown message types are dropped rather than
 *    thrown on, so a Claude Code release that adds an event cannot break the
 *    window.
 *
 * `push` takes one parsed message and returns zero or more UI events. It holds
 * only the small amount of state those rules require, plus the last context
 * reading for the turn's footer.
 *
 * **Subagents.** A Task call's subagent streams its own messages, each tagged
 * with `parent_tool_use_id` (the Task's `tool_use` id). Its tool calls keep
 * that parent so the window can nest them; its prose is not the answer to the
 * user, so it becomes `subagent-text` rather than `text`.
 *
 * **Background tasks.** A subagent (or shell command) in the background answers
 * its call at once with a launch receipt and works on. That `tool-end` is marked
 * `launched`, and the real end comes as a `task-state`.
 */

/** Tokens in the model's context at the last top-level call, out of its window. */
export type ContextUse = { readonly used: number; readonly window: number };

export type TaskEnd = "done" | "failed" | "cancelled";

/** One thing an agent run did: something it said, or a tool call's start and end. */
export type AgentRunStep =
	| { readonly type: "says"; readonly text: string }
	| { readonly type: "tool-start"; readonly id: string; readonly name: string; readonly input: Readonly<Record<string, unknown>> }
	| { readonly type: "tool-end"; readonly id: string; readonly isError: boolean };

export type UiEvent =
	| {
			readonly kind: "session-ready";
			readonly sessionId: string;
			readonly model: string;
			readonly permissionMode: string;
			readonly toolCount: number;
			readonly cwd: string;
			/** Slash commands this session accepts (skills, .claude/commands, built-ins). */
			readonly slashCommands: readonly string[];
	  }
	| { readonly kind: "text-delta"; readonly sessionId: string; readonly text: string }
	| { readonly kind: "text"; readonly sessionId: string; readonly text: string }
	| {
			readonly kind: "subagent-text";
			readonly sessionId: string;
			readonly parentToolUseId: string;
			/** "" when it only tells the model. */
			readonly text: string;
			/** The model the subagent runs on. */
			readonly model?: string;
	  }
	| {
			readonly kind: "tool-start";
			readonly sessionId: string;
			readonly toolUseId: string;
			readonly name: string;
			readonly input: Record<string, unknown>;
			/** The Task call whose subagent made this call; null at top level. */
			readonly parentToolUseId: string | null;
			/** The model that subagent runs on. */
			readonly model?: string;
	  }
	| {
			readonly kind: "tool-end";
			readonly sessionId: string;
			readonly toolUseId: string;
			readonly isError: boolean;
			readonly content: string;
			readonly parentToolUseId: string | null;
			/** The call moved to the background: this is only its launch receipt, and `task-state` tells its end. */
			readonly launched?: true;
	  }
	| {
			/** A background task started (or was resumed) or ended. A foreground one sends none: its `tool-end` is its end. */
			readonly kind: "task-state";
			readonly sessionId: string;
			/** The call that first started the task; its subagent's messages keep naming that one after a resume. */
			readonly toolUseId: string;
			readonly state: "running" | TaskEnd;
			readonly durationMs?: number;
	  }
	| {
			/**
			 * An agent a shell command runs (`codex exec`), as its own log tells it.
			 * Sent whole each time it changes; only the Agents tree draws it.
			 */
			readonly kind: "agent-run";
			readonly sessionId: string;
			readonly runId: string;
			readonly agent: "codex";
			/** The Task call whose subagent ran the command; null when the chat did. */
			readonly parentToolUseId: string | null;
			readonly title: string;
			/** "" until known. */
			readonly model: string;
			/** Absent until known. */
			readonly effort?: string;
			readonly state: "running" | TaskEnd;
			readonly startedAt: number;
			/** Its command works on after the turn that started it. */
			readonly background: boolean;
			/** The agent's own figure, once it ended. */
			readonly durationMs?: number;
	  }
	| {
			/** The level the chat, or a subagent of it, thinks at: told by the CLI, not by what was picked. "" when the model takes none. */
			readonly kind: "agent-effort";
			readonly sessionId: string;
			/** The Task call whose subagent it is; null for the chat itself. */
			readonly parentToolUseId: string | null;
			readonly effort: string;
	  }
	/** `at`: when it was, by the agent's own log. `again`: told before, to a phone that may have missed it. */
	| { readonly kind: "agent-run-step"; readonly sessionId: string; readonly runId: string; readonly step: AgentRunStep; readonly at?: number; readonly again?: true }
	| {
			readonly kind: "turn-end";
			readonly sessionId: string;
			readonly ok: true;
			readonly text: string;
			readonly durationMs: number;
			readonly numTurns: number;
			readonly costUsd: number;
			/** Null when the run reported no usage or no context window. */
			readonly context: ContextUse | null;
	  }
	| {
			/**
			 * The CLI says it is running or idle: the one authoritative turn-over signal.
			 * Messages sent while it works are coalesced into the running turn, so
			 * counting one turn-end per message would leave the chat "working" for good.
			 */
			readonly kind: "session-state";
			readonly sessionId: string;
			readonly state: "running" | "idle";
	  }
	| {
			readonly kind: "compacted";
			readonly sessionId: string;
			readonly trigger: "manual" | "auto";
			readonly preTokens: number;
			readonly postTokens: number | null;
	  }
	| {
			readonly kind: "turn-cancelled";
			readonly sessionId: string;
			readonly durationMs: number;
			/** Messages queued behind the stopped one are answered next; `session-state` says when it is idle. */
			readonly goesOn?: true;
	  }
	| {
			readonly kind: "run-error";
			readonly sessionId: string;
			readonly reason: string;
			readonly message: string;
	  }
	| {
			readonly kind: "rate-limit";
			readonly sessionId: string;
			readonly status: string;
			readonly window: string;
			readonly resetsAt: number;
	  };

type Bag = Record<string, unknown>;

function isBag(value: unknown): value is Bag {
	return typeof value === "object" && value !== null;
}

function str(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** How a task ended, in `task_notification` ("stopped") or `task_updated` ("killed") words; null while it has not. */
function taskEnd(status: unknown): TaskEnd | null {
	if (status === "completed") return "done";
	if (status === "failed") return "failed";
	return status === "stopped" || status === "killed" ? "cancelled" : null;
}

/**
 * The task a structured tool output says it launched: an agent
 * (`async_launched`, `remote_launched`) or a shell command. Null for a result
 * that is the call's real end.
 */
function launchedTask(output: unknown): string | null {
	if (!isBag(output)) return null;
	if (output["status"] === "async_launched" || output["status"] === "remote_launched") return str(output["agentId"]) || str(output["taskId"]);
	return str(output["backgroundTaskId"]) || null;
}

/** Tool results arrive as a string or as content blocks; the card wants text. */
function flattenContent(value: unknown): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) {
		return value
			.map((part) => (isBag(part) && part["type"] === "text" ? str(part["text"]) : ""))
			.filter((text) => text.length > 0)
			.join("\n");
	}
	return "";
}

export class EventConverter {
	/** Last session id seen, for messages that omit it (stream events). */
	#sessionId = "";

	/**
	 * True once deltas have been emitted for the assistant message in flight.
	 * The completed `assistant` message that follows is then redundant text.
	 */
	#streamedText = false;

	/** The session's model from init; picks its entry out of `modelUsage`. */
	#model = "";

	/** Context tokens at the last top-level call; 0 until one reports usage. */
	#lastContext = 0;

	/** The call that first started each task: `task_updated` carries only a task id, and a resume names the call that woke it. */
	readonly #taskCalls = new Map<string, string>();

	/** Calls whose task works in the background and has not ended. */
	readonly #background = new Set<string>();

	/** Calls seen without their level, and whose they are: the hook that tells it names the call only. */
	readonly #callers = new Map<string, string | null>();

	/** Levels told before their call's message came. */
	readonly #levels = new Map<string, string>();

	/** The last level told for the chat (null) and for each subagent. */
	readonly #efforts = new Map<string | null, string>();

	/** A call is about to run at this level. */
	callEffort(toolUseId: string, level: string): UiEvent[] {
		const caller = this.#callers.get(toolUseId);
		if (caller === undefined) {
			this.#levels.set(toolUseId, level);
			return [];
		}
		this.#callers.delete(toolUseId);
		return this.effort(caller, level);
	}

	/** A subagent stopped, and worked at this level. Its id is its task's. */
	stoppedEffort(agentId: string, level: string): UiEvent[] {
		const call = this.#taskCalls.get(agentId);
		return call ? this.effort(call, level) : [];
	}

	/** The level of the chat (null) or of a subagent. Nothing when that was told already, unless it was asked for anew. */
	effort(parentToolUseId: string | null, effort: string, asked = false): UiEvent[] {
		if (!asked && this.#efforts.get(parentToolUseId) === effort) return [];
		this.#efforts.set(parentToolUseId, effort);
		return [{ kind: "agent-effort", sessionId: this.#sessionId, parentToolUseId, effort }];
	}

	push(message: unknown): UiEvent[] {
		if (!isBag(message)) return [];

		const type = str(message["type"]);
		const sessionId = str(message["session_id"], this.#sessionId);
		if (sessionId) this.#sessionId = sessionId;
		const parentToolUseId = str(message["parent_tool_use_id"]) || null;

		switch (type) {
			case "system":
				return this.#system(message, sessionId);
			case "stream_event":
				return this.#streamEvent(message, sessionId, parentToolUseId);
			case "assistant":
				return this.#assistant(message, sessionId, parentToolUseId);
			case "user":
				return this.#user(message, sessionId, parentToolUseId);
			case "result":
				return this.#result(message, sessionId);
			case "rate_limit_event":
				return this.#rateLimit(message, sessionId);
			default:
				return [];
		}
	}

	#system(message: Bag, sessionId: string): UiEvent[] {
		const subtype = str(message["subtype"]);
		if (subtype === "compact_boundary") return this.#compacted(message, sessionId);
		if (subtype === "session_state_changed") {
			const state = str(message["state"]);
			return state === "idle" || state === "running" ? [{ kind: "session-state", sessionId, state }] : [];
		}
		if (subtype === "task_started" || subtype === "task_updated" || subtype === "task_notification") return this.#task(message, sessionId);
		// hook_started / hook_response / status carry nothing the UI draws.
		if (subtype !== "init") return [];

		this.#model = str(message["model"]);
		const tools = message["tools"];
		const commands = message["slash_commands"];
		return [
			{
				kind: "session-ready",
				sessionId,
				model: str(message["model"]),
				permissionMode: str(message["permissionMode"]),
				toolCount: Array.isArray(tools) ? tools.length : 0,
				cwd: str(message["cwd"]),
				slashCommands: Array.isArray(commands) ? commands.filter((c): c is string => typeof c === "string") : [],
			},
		];
	}

	/**
	 * A background task's start and end. The end is told twice, by
	 * `task_updated` and then `task_notification`; the first one counts.
	 */
	#task(message: Bag, sessionId: string): UiEvent[] {
		const toolUseId = this.#taskCall(str(message["task_id"]), str(message["tool_use_id"]));
		if (!toolUseId) return [];
		const patch = message["patch"];
		const change = isBag(patch) ? patch : message;
		if (change["is_backgrounded"] === true && !taskEnd(change["status"])) {
			this.#background.add(toolUseId);
			return [{ kind: "task-state", sessionId, toolUseId, state: "running" }];
		}
		const state = taskEnd(change["status"]);
		if (state) this.#efforts.delete(toolUseId);
		if (!state || !this.#background.delete(toolUseId)) return [];
		return [{ kind: "task-state", sessionId, toolUseId, state }];
	}

	/** The CLI is gone and its background tasks with it: each one that had not ended was cancelled. */
	endBackground(sessionId: string): UiEvent[] {
		const ended = [...this.#background].map((toolUseId): UiEvent => ({ kind: "task-state", sessionId, toolUseId, state: "cancelled" }));
		this.#background.clear();
		return ended;
	}

	/** The call a task belongs to: the first one seen with it. Empty when none was. */
	#taskCall(taskId: string, toolUseId: string): string {
		const known = this.#taskCalls.get(taskId);
		if (known) return known;
		if (taskId && toolUseId) this.#taskCalls.set(taskId, toolUseId);
		return toolUseId;
	}

	#compacted(message: Bag, sessionId: string): UiEvent[] {
		const meta = message["compact_metadata"];
		if (!isBag(meta)) return [];
		const post = num(meta["post_tokens"]);
		// A turn that only compacts (/compact) makes no new call to read usage
		// from; without this its footer would report the size before compaction.
		this.#lastContext = post;
		return [
			{
				kind: "compacted",
				sessionId,
				trigger: meta["trigger"] === "manual" ? "manual" : "auto",
				preTokens: num(meta["pre_tokens"]),
				postTokens: post > 0 ? post : null,
			},
		];
	}

	#streamEvent(message: Bag, sessionId: string, parentToolUseId: string | null): UiEvent[] {
		// A subagent's deltas are not the answer; its complete text arrives as
		// subagent-text. Returning before the flag below also keeps its stream
		// from suppressing the main answer's completed text.
		if (parentToolUseId) return [];
		const event = message["event"];
		if (!isBag(event)) return [];
		if (str(event["type"]) === "message_start") this.#streamedText = false;
		if (str(event["type"]) !== "content_block_delta") return [];

		const delta = event["delta"];
		if (!isBag(delta) || str(delta["type"]) !== "text_delta") return [];

		const text = str(delta["text"]);
		if (!text) return [];

		this.#streamedText = true;
		return [{ kind: "text-delta", sessionId, text }];
	}

	#assistant(message: Bag, sessionId: string, parentToolUseId: string | null): UiEvent[] {
		const inner = message["message"];
		if (!parentToolUseId && isBag(inner)) this.#recordUsage(inner["usage"]);
		const content = isBag(inner) ? inner["content"] : undefined;
		if (!Array.isArray(content)) return [];

		// The call that starts a subagent rarely names its model; the subagent's own messages do.
		const ran = parentToolUseId && isBag(inner) ? str(inner["model"]) : "";
		const model: { readonly model?: string } = ran && ran !== "<synthetic>" ? { model: ran } : {};
		const events: UiEvent[] = [];
		for (const block of content) {
			if (!isBag(block)) continue;

			if (block["type"] === "tool_use") {
				const input = block["input"];
				events.push({
					kind: "tool-start",
					sessionId,
					toolUseId: str(block["id"]),
					name: str(block["name"]),
					input: isBag(input) ? input : {},
					parentToolUseId,
					...model,
				});
				const toolUseId = str(block["id"]);
				const level = this.#levels.get(toolUseId);
				this.#callers.set(toolUseId, parentToolUseId);
				if (level !== undefined) {
					this.#levels.delete(toolUseId);
					events.push(...this.callEffort(toolUseId, level));
				}
				continue;
			}

			if (block["type"] === "text" && parentToolUseId) {
				const text = str(block["text"]);
				if (text) events.push({ kind: "subagent-text", sessionId, parentToolUseId, text, ...model });
				continue;
			}

			// Already shown delta by delta; emitting it again prints it twice.
			if (block["type"] === "text" && !this.#streamedText) {
				const text = str(block["text"]);
				if (text) events.push({ kind: "text", sessionId, text });
			}
		}
		// It only thought: that names its model too.
		if (events.length === 0 && parentToolUseId && model.model) events.push({ kind: "subagent-text", sessionId, parentToolUseId, text: "", ...model });
		return events;
	}

	/**
	 * Everything the model read on this call: fresh input plus both cache
	 * kinds. The last top-level call wins; a subagent has a context of its own.
	 * A call reporting nothing (a synthetic error message) keeps the last reading.
	 */
	#recordUsage(usage: unknown): void {
		if (!isBag(usage)) return;
		const used =
			num(usage["input_tokens"]) + num(usage["cache_read_input_tokens"]) + num(usage["cache_creation_input_tokens"]);
		if (used > 0) this.#lastContext = used;
	}

	/**
	 * The session model's window from `modelUsage` (keys can carry suffixes,
	 * hence "includes"); failing a match, the largest window reported.
	 */
	#contextWindow(modelUsage: unknown): number {
		if (!isBag(modelUsage)) return 0;
		let largest = 0;
		for (const [key, entry] of Object.entries(modelUsage)) {
			if (!isBag(entry)) continue;
			const window = num(entry["contextWindow"]);
			if (this.#model && key.includes(this.#model) && window > 0) return window;
			largest = Math.max(largest, window);
		}
		return largest;
	}

	#context(message: Bag): ContextUse | null {
		const window = this.#contextWindow(message["modelUsage"]);
		return this.#lastContext > 0 && window > 0 ? { used: this.#lastContext, window } : null;
	}

	#user(message: Bag, sessionId: string, parentToolUseId: string | null): UiEvent[] {
		const inner = message["message"];
		const content = isBag(inner) ? inner["content"] : undefined;
		if (!Array.isArray(content)) return [];

		const launched = launchedTask(message["tool_use_result"]);
		const events: UiEvent[] = [];
		for (const block of content) {
			if (!isBag(block) || block["type"] !== "tool_result") continue;
			const toolUseId = str(block["tool_use_id"]);
			// Refused before the hook, or a CLI that tells no level.
			this.#callers.delete(toolUseId);
			const isError = block["is_error"] === true;
			if (launched !== null && !isError) {
				this.#taskCall(launched, toolUseId);
				this.#background.add(toolUseId);
			}
			if (!this.#background.has(toolUseId)) this.#efforts.delete(toolUseId);
			events.push({
				kind: "tool-end",
				sessionId,
				toolUseId,
				isError,
				content: flattenContent(block["content"]),
				parentToolUseId,
				// A subagent's own results come without the structured output, so
				// what task_started said counts as well.
				...(!isError && this.#background.has(toolUseId) ? { launched: true as const } : {}),
			});
		}
		return events;
	}

	#result(message: Bag, sessionId: string): UiEvent[] {
		this.#streamedText = false;
		// A stopped turn leaves calls that never ran.
		for (const [id, caller] of this.#callers) if (caller === null) this.#callers.delete(id);
		const subtype = str(message["subtype"]);

		if (subtype !== "success") {
			// Pressing Stop comes back as a failure: `error_during_execution`,
			// `is_error: true`, no result text. Only `terminal_reason` says it
			// was a cancellation — and a cancel the user asked for must not be
			// dressed up as an error.
			if (["aborted_streaming", "aborted_tools"].includes(str(message["terminal_reason"]))) {
				return [
					{
						kind: "turn-cancelled",
						sessionId,
						durationMs: num(message["duration_ms"]),
						goesOn: true,
					},
				];
			}

			const resultText = str(message["result"]).trim();
			const errors = Array.isArray(message["errors"])
				? message["errors"]
						.filter((e): e is string => typeof e === "string" && e.trim().length > 0)
						.map((e) => e.trim())
				: [];
			const parts = resultText ? [resultText, ...errors.filter((e) => e !== resultText)] : errors;

			return [
				{
					kind: "run-error",
					sessionId,
					reason: subtype || "unknown",
					message: parts.length > 0 ? parts.join("\n") : subtype || "The run did not finish.",
				},
			];
		}

		return [
			{
				kind: "turn-end",
				sessionId,
				ok: true,
				text: str(message["result"]),
				durationMs: num(message["duration_ms"]),
				numTurns: num(message["num_turns"]),
				costUsd: num(message["total_cost_usd"]),
				context: this.#context(message),
			},
		];
	}

	#rateLimit(message: Bag, sessionId: string): UiEvent[] {
		const info = message["rate_limit_info"];
		if (!isBag(info)) return [];

		return [
			{
				kind: "rate-limit",
				sessionId,
				status: str(info["status"]),
				window: str(info["rateLimitType"]),
				resetsAt: num(info["resetsAt"]),
			},
		];
	}
}
