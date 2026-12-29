import { randomUUID } from "node:crypto";
import { EventConverter, type UiEvent } from "./events.ts";
import type { ChatImage } from "../../shared/images.ts";
import type { SlashCommandInfo } from "../agents/registry.ts";
import { normaliseUsage, type ClaudeUsage } from "../../shared/usage.ts";

/**
 * One chat = one live Claude Code session.
 *
 * Streaming input matters for more than follow-up messages: `interrupt()` and
 * `setPermissionMode()` only exist in streaming mode, so Stop and the mode
 * switch depend on holding the input open rather than starting a fresh query
 * per message.
 *
 * The SDK enters through `deps.query`, which keeps this class testable without
 * spending quota — the tests drive it with messages recorded from real runs.
 */

type ContentBlock =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly source: { readonly type: "base64"; readonly media_type: string; readonly data: string } };

export type SdkUserMessage = {
	readonly type: "user";
	readonly message: { readonly role: "user"; readonly content: string | readonly ContentBlock[] };
	readonly parent_tool_use_id: null;
};

export type QueryParams = {
	/** A stream for a chat (Stop and the mode switch need one); a string for a one-off question. */
	readonly prompt: AsyncIterable<SdkUserMessage> | string;
	readonly options: Record<string, unknown>;
};

export type QueryHandle = AsyncGenerator<unknown, void> & {
	interrupt?: () => Promise<unknown>;
	/** Ends the query and its CLI process. */
	close?: () => void;
	setPermissionMode?: (mode: string) => Promise<void>;
	setModel?: (model?: string) => Promise<void>;
	/** The SDK's mid-session settings layer; effort changes go through `effortLevel`. */
	applyFlagSettings?: (settings: Record<string, unknown>) => Promise<void>;
	/** What the session runs with, the level that "default" stands for included. */
	getSettings?: () => Promise<unknown>;
	supportedCommands?: () => Promise<{ name: string; description: string; argumentHint: string }[]>;
	/** Experimental in the SDK, and may vanish: always optional here. */
	usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (opts?: { skipBehaviors?: boolean }) => Promise<unknown>;
};

/** A usage answer slower than this is given up on; the window asks again later. */
const USAGE_TIMEOUT_MS = 10_000;

export type QueryFn = (params: QueryParams) => QueryHandle;

export type ApprovalDecision = "allow" | "deny";

export type ApprovalRequest = {
	readonly id: string;
	readonly toolName: string;
	readonly input: Record<string, unknown>;
};

type PermissionResult =
	| { readonly behavior: "allow"; readonly updatedInput?: Record<string, unknown> }
	| { readonly behavior: "deny"; readonly message: string };

export type SessionDeps = {
	readonly query: QueryFn;
	/** The real executable, from the locator — never npm's shim. */
	readonly claudePath: string;
	readonly cwd: string;
	readonly onEvent: (event: UiEvent) => void;
	readonly onApproval: (request: ApprovalRequest) => void;
	readonly resume?: string;
	/** The TeezOS note, appended to Claude Code's own system prompt. */
	readonly context?: string;
	/** Added to the process environment: the Lead's `teezos` command finds TeezOS through it. */
	readonly env?: Readonly<Record<string, string>>;
	readonly permissionMode?: string;
	/** "" or absent means the account's default model. */
	readonly model?: string;
	/** "" or absent sends no effort: the model's own default. */
	readonly effort?: string;
	readonly newId?: () => string;
};

/**
 * An async iterable the session can push into while the CLI reads from it.
 * One waiter at a time, which is all a single session needs.
 */
class PushStream implements AsyncIterable<SdkUserMessage> {
	#queue: SdkUserMessage[] = [];
	#waiting: ((result: IteratorResult<SdkUserMessage>) => void) | null = null;
	#closed = false;

	push(message: SdkUserMessage): void {
		if (this.#closed) return;
		const waiter = this.#waiting;
		if (waiter) {
			this.#waiting = null;
			waiter({ value: message, done: false });
			return;
		}
		this.#queue.push(message);
	}

	close(): void {
		this.#closed = true;
		const waiter = this.#waiting;
		if (waiter) {
			this.#waiting = null;
			waiter({ value: undefined, done: true });
		}
	}

	[Symbol.asyncIterator](): AsyncIterator<SdkUserMessage> {
		return {
			next: (): Promise<IteratorResult<SdkUserMessage>> => {
				const queued = this.#queue.shift();
				if (queued) return Promise.resolve({ value: queued, done: false });
				if (this.#closed) return Promise.resolve({ value: undefined, done: true });
				return new Promise((resolve) => {
					this.#waiting = resolve;
				});
			},
		};
	}
}

export class ClaudeSession {
	readonly #deps: SessionDeps;
	#input = new PushStream();
	#converter = new EventConverter();
	readonly #pending = new Map<string, (result: PermissionResult) => void>();
	/**
	 * The CLI's own stderr, kept only until a turn ends.
	 *
	 * A failure on the user's machine showed a card reading just
	 * "error_during_execution": Claude Code had died before creating a session,
	 * so its own logs held nothing, and the only account of what happened went
	 * to a stderr nobody was reading.
	 */
	#stderr: string[] = [];
	#handle: QueryHandle | null = null;
	#sessionId = "";
	#model: string;
	#effort: string;
	#permissionMode: string;
	#inTurn = false;
	#disposed = false;

	constructor(deps: SessionDeps) {
		this.#deps = deps;
		this.#model = deps.model ?? "";
		this.#effort = deps.effort ?? "";
		this.#permissionMode = deps.permissionMode ?? "default";
	}

	/** The id Claude Code gave this session, once it has reported one. */
	get sessionId(): string {
		return this.#sessionId;
	}

	send(text: string, images: readonly ChatImage[] = []): void {
		if (this.#disposed) return;
		if (!this.#handle) this.#start();
		this.#inTurn = true;
		const content: string | ContentBlock[] =
			images.length === 0
				? text
				: [
						...images.map((image) => ({ type: "image" as const, source: { type: "base64" as const, media_type: image.mediaType, data: image.data } })),
						// An image on its own needs no words; an empty text block is an API error.
						...(text ? [{ type: "text" as const, text }] : []),
					];
		this.#input.push({
			type: "user",
			message: { role: "user", content },
			parent_tool_use_id: null,
		});
	}

	/** Settle an APPROVE / DENY (or AskUserQuestion) card. Unknown ids are stale clicks; ignore them. */
	respondToApproval(id: string, decision: ApprovalDecision, updatedInput?: Record<string, unknown>): void {
		const resolve = this.#pending.get(id);
		if (!resolve) return;
		this.#pending.delete(id);
		if (decision === "allow") {
			resolve(updatedInput ? { behavior: "allow", updatedInput } : { behavior: "allow" });
			return;
		}
		resolve({ behavior: "deny", message: "Denied in TeezOS." });
	}

	/** Stop the current turn. Interrupting keeps the session alive to resume. */
	async stop(): Promise<void> {
		await this.#handle?.interrupt?.();
	}

	async setPermissionMode(mode: string): Promise<void> {
		this.#permissionMode = mode;
		await this.#handle?.setPermissionMode?.(mode);
	}

	/** Switch model mid-session; before the first message it applies at start. */
	async setModel(model: string): Promise<void> {
		this.#model = model;
		await this.#handle?.setModel?.(model || undefined);
		// Each model has its own default level, and its own highest.
		void this.#askEffort();
	}

	/**
	 * Switch effort mid-session (the next request uses it); before the first
	 * message it applies at start. "" goes back to the model's default.
	 */
	async setEffort(effort: string): Promise<void> {
		this.#effort = effort;
		await this.#handle?.applyFlagSettings?.({ effortLevel: effort || null });
		void this.#askEffort();
	}

	/** Tell the level the chat's next request uses: the CLI knows it, whatever was picked. */
	async #askEffort(): Promise<void> {
		const handle = this.#handle;
		const converter = this.#converter;
		try {
			const settings = (await handle?.getSettings?.()) as { readonly applied?: { readonly effort?: unknown } } | undefined;
			const effort = settings?.applied?.effort;
			if (this.#handle !== handle || (typeof effort !== "string" && effort !== null)) return;
			for (const event of converter.effort(null, effort ?? "", true)) this.#deps.onEvent(event);
		} catch {
			// An older CLI, or one that just ended: what was picked is shown.
		}
	}

	/** Runs before every tool call, a subagent's too, and names the level it was made at. It decides nothing. */
	#watchEffort(converter: EventConverter): Record<string, unknown> {
		const hook = async (input: unknown): Promise<Record<string, never>> => {
			const { tool_use_id: call, effort } = input as { readonly tool_use_id?: unknown; readonly effort?: { readonly level?: unknown } };
			if (typeof call === "string" && typeof effort?.level === "string" && !this.#disposed) {
				for (const event of converter.callEffort(call, effort.level)) this.#deps.onEvent(event);
			}
			return {};
		};
		// One that only answers makes no call: it tells its level when it is done.
		const stopped = async (input: unknown): Promise<Record<string, never>> => {
			const { agent_id: agent, effort } = input as { readonly agent_id?: unknown; readonly effort?: { readonly level?: unknown } };
			if (typeof agent === "string" && typeof effort?.level === "string" && !this.#disposed) {
				for (const event of converter.stoppedEffort(agent, effort.level)) this.#deps.onEvent(event);
			}
			return {};
		};
		return { PreToolUse: [{ hooks: [hook] }], SubagentStop: [{ hooks: [stopped] }] };
	}

	/**
	 * The slash commands this session accepts, with the descriptions and
	 * argument hints init's bare name list lacks. Empty until the first
	 * message starts the session: only a live query can be asked.
	 */
	async commands(): Promise<SlashCommandInfo[]> {
		try {
			const commands = (await this.#handle?.supportedCommands?.()) ?? [];
			return commands.map(({ name, description, argumentHint }) => ({ name, description, argumentHint }));
		} catch {
			// A query that ended or failed cannot be asked; the menu then shows
			// TeezAI's own commands rather than an error.
			return [];
		}
	}

	/**
	 * Claude's plan limits (5-hour, weekly, per model), read from the live
	 * query. Null before the first message (no query yet), when the SDK lacks
	 * the method, throws, answers in a shape not understood, or takes too long.
	 */
	async usage(): Promise<ClaudeUsage | null> {
		const ask = this.#handle?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
		if (!this.#handle || !ask) return null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), USAGE_TIMEOUT_MS);
		});
		try {
			// skipBehaviors: only the limits are wanted, not a scan of a week of local transcripts.
			const raw = await Promise.race([ask.call(this.#handle, { skipBehaviors: true }), timeout]);
			return normaliseUsage(raw);
		} catch {
			return null;
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Close the session. Anything still waiting on a click is denied — a
	 * promise nobody can answer would hang the CLI until it timed out.
	 * Interrupts an in-flight turn before closing the SDK handle so the
	 * underlying CLI process actually stops.
	 */
	dispose(): void {
		this.#disposed = true;
		this.#inTurn = false;
		for (const [id, resolve] of this.#pending) {
			this.#pending.delete(id);
			resolve({ behavior: "deny", message: "The session closed before you answered." });
		}
		this.#input.close();
		const handle = this.#handle;
		this.#handle = null;
		if (!handle) return;
		const closeHandle = (): void => {
			try {
				handle.close?.();
			} catch {
				// Already gone.
			}
		};
		if (handle.interrupt) {
			let closed = false;
			const finish = (): void => {
				if (closed) return;
				closed = true;
				clearTimeout(fallback);
				closeHandle();
			};
			// If interrupt hangs on a stuck CLI, still close the handle shortly after.
			const fallback = setTimeout(finish, 2_000);
			fallback.unref?.();
			void Promise.resolve(handle.interrupt()).catch(() => undefined).finally(finish);
		} else {
			closeHandle();
		}
	}

	#start(): void {
		this.#converter = new EventConverter();
		const options: Record<string, unknown> = {
			cwd: this.#deps.cwd,
			pathToClaudeCodeExecutable: this.#deps.claudePath,
			// Load the user's own CLAUDE.md, skills, hooks and MCP servers, so
			// the app behaves like their terminal rather than a bare agent.
			settingSources: ["user", "project", "local"],
			includePartialMessages: true,
			// Opt in to the CLI's running/idle signal: it is how the window knows a turn is over
			// when messages sent mid-turn were folded into it.
			env: { ...process.env, ...this.#deps.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1" },
			permissionMode: this.#permissionMode,
			// TeezOS offers Bypass in the mode picker (both at start and mid-session),
			// which the SDK refuses unless this flag is enabled.
			allowDangerouslySkipPermissions: true,
			canUseTool: this.#canUseTool,
			hooks: this.#watchEffort(this.#converter),
			stderr: (data: string) => this.#recordStderr(data),
		};
		const resume = this.#sessionId || this.#deps.resume;
		if (resume !== undefined) options["resume"] = resume;
		// Claude Code's own prompt, as in their terminal, plus where it is running.
		if (this.#deps.context) options["systemPrompt"] = { type: "preset", preset: "claude_code", append: this.#deps.context };
		if (this.#model) options["model"] = this.#model;
		if (this.#effort) options["effort"] = this.#effort;

		this.#handle = this.#deps.query({ prompt: this.#input, options });
		void this.#drain(this.#handle);
	}

	/** Keep the tail; a crash loop could otherwise print megabytes. */
	#recordStderr(data: string): void {
		for (const line of data.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (trimmed) this.#stderr.push(trimmed);
		}
		if (this.#stderr.length > 20) this.#stderr = this.#stderr.slice(-20);
	}

	/** Attach what the CLI said to an error the user is about to read. */
	#explain(message: string): string {
		if (this.#stderr.length === 0) return message;
		return `${message}\n\n${this.#stderr.join("\n")}`;
	}

	async #drain(handle: QueryHandle): Promise<void> {
		const input = this.#input;
		const converter = this.#converter;
		let errored = false;
		try {
			for await (const message of handle) {
				for (const event of converter.push(message)) {
					if (event.kind === "session-ready") {
						this.#sessionId = event.sessionId;
						void this.#askEffort();
					}
					if (
						event.kind === "turn-end" ||
						// What is queued behind a stopped turn is answered next: idle says when that is done.
						(event.kind === "turn-cancelled" && !event.goesOn) ||
						event.kind === "run-error" ||
						(event.kind === "session-state" && event.state === "idle")
					) {
						this.#inTurn = false;
					}
					// A turn that finished has nothing to explain; drop the noise
					// so it cannot surface against some later failure.
					if (event.kind === "turn-end") this.#stderr = [];
					this.#deps.onEvent(
						event.kind === "run-error"
							? { ...event, message: this.#explain(event.message) }
							: event,
					);
				}
			}
		} catch (error) {
			errored = true;
			this.#inTurn = false;
			if (!this.#disposed) {
				this.#deps.onEvent({
					kind: "run-error",
					sessionId: this.#sessionId,
					reason: "sdk-error",
					message: this.#explain(
						error instanceof Error ? error.message : String(error),
					),
				});
			}
			this.#stderr = [];
		} finally {
			// Reset the handle and input stream so the next send (including AutoContinue)
			// starts a fresh CLI process resuming from `#sessionId`.
			if (this.#handle === handle) {
				this.#handle = null;
				input.close();
				this.#input = new PushStream();
			}
			// Between turns nothing else would say that what still worked in the background has stopped.
			if (!this.#disposed) for (const event of converter.endBackground(this.#sessionId)) this.#deps.onEvent(event);
			if (!errored && !this.#disposed && this.#inTurn) {
				this.#inTurn = false;
				this.#deps.onEvent({
					kind: "run-error",
					sessionId: this.#sessionId,
					reason: "claude-exit",
					message: this.#explain("Claude Code exited unexpectedly."),
				});
				this.#stderr = [];
			}
		}
	}

	readonly #canUseTool = (
		toolName: string,
		input: Record<string, unknown>,
		options: { signal: AbortSignal },
	): Promise<PermissionResult> =>
		new Promise<PermissionResult>((resolve) => {
			const id = (this.#deps.newId ?? randomUUID)();
			this.#pending.set(id, resolve);

			options.signal.addEventListener("abort", () => {
				if (!this.#pending.delete(id)) return;
				resolve({ behavior: "deny", message: "The run was cancelled." });
			});

			this.#deps.onApproval({ id, toolName, input });
		});
}
