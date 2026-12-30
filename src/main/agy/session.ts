import { execFile, spawn as nodeSpawn } from "node:child_process";
import { agyNote, wrapForAgy } from "../../shared/agent-context.ts";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { UiEvent } from "../claude/events.ts";
import type { ApprovalDecision } from "../claude/service.ts";
import type { ChatImage } from "../../shared/images.ts";
import { appendAttachedImages, writeTurnImages } from "../agents/turn-images.ts";
import type { AgentSession, SlashCommandInfo } from "../agents/registry.ts";
import { AgyEventConverter } from "./events.ts";
import { readAgyQuestion } from "./question.ts";
import { agyLaunch } from "./launch.ts";
import { AgySubagentWatcher, parseSubagentLaunch, type AgySubagentWatcherOptions, type SubagentWatcherLike } from "./subagents.ts";

/**
 * One Antigravity chat. Each message is its own `agy` run, continued with
 * `--conversation <id>` from the second one on, the prompt written to stdin as
 * stream-json (`{"event":"user","message":{"content":…}}`) so its length and
 * characters never meet a command line.
 *
 * Headless agy cannot ask for permission mid-run, so there are no approval
 * cards: the chat's mode decides up front what it may do. Stop kills the run;
 * the conversation id survives, so the next message carries on.
 */

export type ChildLike = {
	readonly stdin: Writable;
	readonly stdout: Readable;
	readonly stderr: Readable;
	readonly pid?: number | undefined;
	on(event: "exit" | "close", listener: (code: number | null) => void): unknown;
	on(event: "error", listener: (error: Error) => void): unknown;
	kill(): unknown;
};

export type SpawnFn = (file: string, args: readonly string[], options: { readonly cwd: string; readonly env?: Readonly<Record<string, string>> }) => ChildLike;

export type AgySessionDeps = {
	readonly agyPath: string;
	readonly cwd: string;
	readonly model: string;
	readonly permission: string;
	readonly effort: string;
	/**
	 * A one-off /btw run: no slash command or skill expansion (`--disable-slash-commands`),
	 * so text from the hand-over summary can never invoke one. agy (checked against
	 * `agy --help`) has no flag that turns off MCP servers or tools for one run, and no
	 * way to delete a conversation: plan mode is what keeps a side question read-only.
	 */
	readonly sideQuestion?: boolean;
	readonly resume?: string;
	/** The TeezOS note: agy has no prompt option, so it leads the first message of a new conversation. */
	readonly context?: string;
	/** Added to the process environment: the Lead's `teezos` command finds TeezOS through it. */
	readonly env?: Readonly<Record<string, string>>;
	readonly onEvent: (event: UiEvent) => void;
	readonly spawn?: SpawnFn;
	/** Ends the process and anything it started. */
	readonly killTree?: (child: ChildLike) => void;
	readonly now?: () => number;
	/** Watches a launched Antigravity subagent's transcript; injected in tests. */
	readonly createSubagentWatcher?: (options: AgySubagentWatcherOptions) => SubagentWatcherLike;
};

export const defaultSpawn: SpawnFn = (file, args, options) => {
	// On Windows through a hidden cmd.exe console, so the helpers agy and Codex
	// start themselves share it instead of each opening a visible window.
	const launch = agyLaunch(file, args, process.platform, process.env["ComSpec"]);
	return nodeSpawn(launch.file, [...launch.args], {
		cwd: options.cwd,
		...(options.env ? { env: { ...process.env, ...options.env } } : {}),
		windowsHide: true,
		windowsVerbatimArguments: launch.verbatim,
		stdio: ["pipe", "pipe", "pipe"],
		// Its own process group on Linux, so Stop can take its helpers down too.
		detached: process.platform !== "win32",
	});
};

export function defaultKillTree(child: ChildLike): void {
	if (!child.pid) {
		child.kill();
		return;
	}
	if (process.platform === "win32") {
		// agy starts helpers of its own; /T takes the whole tree down.
		execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
		return;
	}
	try {
		process.kill(-child.pid, "SIGTERM");
	} catch {
		child.kill();
	}
}

/** How many times one message is picked up again after a refusal cut it short. */
const MAX_CONTINUES = 2;

function continueNote(refused: readonly string[]): string {
	return agyNote(
		`This is TeezOS, not the user. Your turn was cut short because an action was refused (${refused.join(", ")}): this run cannot ask the user for permission. Do not try that action again or work around it. Go on with the user's task without it, then give your full answer. If something could not be done because of the refusal, say so in it.`,
	);
}

export function permissionFlags(permission: string): string[] {
	switch (permission) {
		case "plan":
			return ["--mode", "plan"];
		case "accept-edits":
			return ["--mode", "accept-edits"];
		case "full-auto":
			return ["--dangerously-skip-permissions"];
		default:
			return [];
	}
}

export class AgySession implements AgentSession {
	readonly #deps: AgySessionDeps;
	#conversationId: string;
	#model: string;
	#permission: string;
	#effort: string;
	#child: ChildLike | null = null;
	#queue: { readonly text: string; readonly images: readonly ChatImage[] }[] = [];
	#stopped = false;
	#startedAt = 0;
	#disposed = false;
	readonly #pendingSubagents = new Set<string>();
	readonly #watchers = new Map<string, SubagentWatcherLike>();
	/** Temp image dirs kept alive across auto-continues or failed turns so retries still find them. */
	readonly #retainedImages: { readonly dir: string; cleanup(): void }[] = [];

	constructor(deps: AgySessionDeps) {
		this.#deps = deps;
		this.#conversationId = deps.resume ?? "";
		this.#model = deps.model;
		this.#permission = deps.permission;
		this.#effort = deps.effort;
	}

	get conversationId(): string {
		return this.#conversationId;
	}

	/** The conversation id, under the name every agent session shares. */
	get sessionId(): string {
		return this.#conversationId;
	}

	send(text: string, images: readonly ChatImage[] = []): void {
		if (this.#disposed) return;
		if (this.#child) {
			this.#queue.push({ text, images });
			return;
		}
		this.#run(text, images);
	}

	async stop(): Promise<void> {
		this.#queue = [];
		this.#stopWatchers();
		if (!this.#child) return;
		this.#stopped = true;
		(this.#deps.killTree ?? defaultKillTree)(this.#child);
	}

	/** Nothing to settle: a headless run never asks. */
	respondToApproval(_id: string, _decision: ApprovalDecision): void {}

	async setModel(model: string): Promise<void> {
		this.#model = model;
	}

	async setPermissionMode(mode: string): Promise<void> {
		this.#permission = mode;
	}

	/** Each turn is its own agy run, so the next one simply uses it. */
	async setEffort(effort: string): Promise<void> {
		this.#effort = effort;
	}

	/** Headless agy reports no slash commands, and a run takes none. */
	async commands(): Promise<SlashCommandInfo[]> {
		return [];
	}

	dispose(): void {
		this.#disposed = true;
		void this.stop();
		this.#cleanupRetainedImages();
	}

	#cleanupRetainedImages(): void {
		while (this.#retainedImages.length > 0) {
			this.#retainedImages.pop()?.cleanup();
		}
	}

	args(extraDirs: readonly string[] = []): string[] {
		const effortMatch = /-(low|medium|high|xhigh)$/.exec(this.#model);
		const effectiveEffort = effortMatch?.[1] ?? (this.#effort || "medium");
		return [
			"--input-format",
			"stream-json",
			"--output-format",
			"stream-json",
			"--add-dir",
			this.#deps.cwd,
			...extraDirs.flatMap((dir) => ["--add-dir", dir]),
			"--effort",
			effectiveEffort,
			...(this.#model ? ["--model", this.#model] : []),
			...(this.#conversationId ? ["--conversation", this.#conversationId] : []),
			...permissionFlags(this.#permission),
			...(this.#deps.sideQuestion ? ["--disable-slash-commands"] : []),
			// The prompt comes on stdin; an empty -p= keeps print mode on.
			"-p=",
		];
	}

	#run(text: string, images: readonly ChatImage[] = [], continues = 0): void {
		const now = this.#deps.now ?? Date.now;
		this.#stopped = false;
		if (continues === 0) this.#startedAt = now();
		const converter = new AgyEventConverter({ model: this.#model, questionAt: readAgyQuestion });
		const stderr: string[] = [];
		let sawResult = false;
		let goOn: string | null = null;
		const written = writeTurnImages(images);
		const asked = written ? appendAttachedImages(text, written.paths) : text;
		const prompt = this.#deps.context && !this.#conversationId ? wrapForAgy(asked, this.#deps.context) : asked;
		const extraDirs = [...this.#retainedImages.map((w) => w.dir), ...(written ? [written.dir] : [])];

		let child: ChildLike;
		try {
			child = (this.#deps.spawn ?? defaultSpawn)(this.#deps.agyPath, this.args(extraDirs), { cwd: this.#deps.cwd, ...(this.#deps.env ? { env: this.#deps.env } : {}) });
		} catch (error) {
			written?.cleanup();
			this.#emit({ kind: "run-error", sessionId: this.#conversationId, reason: "agy-not-found", message: String(error) });
			return;
		}
		this.#child = child;

		const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
		lines.on("line", (line) => {
			if (!line.trim()) return;
			let parsed: unknown;
			try {
				parsed = JSON.parse(line);
			} catch {
				return;
			}
			const converted = converter.push(parsed);
			if (converter.cutShortBy.length > 0 && continues < MAX_CONTINUES && !this.#stopped) {
				goOn = continueNote(converter.cutShortBy);
				sawResult = true;
				return;
			}
			for (const event of converted) {
				if (event.kind === "turn-end" || (event.kind === "run-error" && event.reason === "agy-error")) sawResult = true;
				if (event.kind === "tool-start" && event.name === "invoke_subagent") {
					this.#pendingSubagents.add(event.toolUseId);
				}
				if (event.kind === "tool-end" && this.#pendingSubagents.delete(event.toolUseId)) {
					if (!event.isError) {
						const launch = parseSubagentLaunch(event.content);
						if (launch) {
							this.#startWatcher(event.toolUseId, event.sessionId || this.#conversationId, launch.logPath);
							continue;
						}
					}
				}
				// agy's duration_seconds counts from the conversation's start, not this turn's.
				this.#emit(event.kind === "turn-end" ? { ...event, durationMs: now() - this.#startedAt } : event);
			}
			if (converter.conversationId) this.#conversationId = converter.conversationId;
		});
		child.stderr.on("data", (chunk: Buffer | string) => {
			for (const part of String(chunk).split(/\r?\n/)) if (part.trim()) stderr.push(part.trim());
			if (stderr.length > 20) stderr.splice(0, stderr.length - 20);
		});

		let finished = false;
		const finish = (code: number | null, spawnError?: Error): void => {
			if (finished) return;
			finished = true;
			lines.close();
			this.#child = null;
			const completedCleanly = sawResult && goOn === null && !this.#stopped && !this.#disposed;
			if (completedCleanly) {
				written?.cleanup();
				this.#cleanupRetainedImages();
			} else if (written) {
				if (this.#disposed) written.cleanup();
				else this.#retainedImages.push(written);
			}
			if (this.#stopped) {
				this.#emit({ kind: "turn-cancelled", sessionId: this.#conversationId, durationMs: now() - this.#startedAt });
			} else if (!sawResult) {
				this.#emit({
					kind: "run-error",
					sessionId: this.#conversationId,
					reason: spawnError ? "agy-not-found" : "agy-exit",
					message: [spawnError?.message ?? `Antigravity exited with code ${code ?? "?"}.`, ...stderr].join("\n"),
				});
			}
			if (goOn !== null && !this.#stopped && !this.#disposed) {
				this.#run(goOn, [], continues + 1);
				return;
			}
			const next = this.#queue.shift();
			if (next !== undefined && !this.#disposed) this.#run(next.text, next.images);
		};
		// "close", not "exit": exit can fire while stdout still holds the final
		// result line; close waits until the streams are drained.
		child.on("close", (code) => finish(code));
		child.on("error", (error) => finish(null, error));

		child.stdin.on("error", () => undefined);
		child.stdin.end(`${JSON.stringify({ event: "user", message: { content: prompt } })}\n`);
	}

	#startWatcher(parentToolUseId: string, sessionId: string, logPath: string): void {
		this.#watchers.get(parentToolUseId)?.stop();
		const create = this.#deps.createSubagentWatcher ?? ((opts) => new AgySubagentWatcher(opts));
		let done = false;
		const watcher = create({
			parentToolUseId,
			sessionId,
			logPath,
			onEvent: (event) => this.#emit(event),
			onDone: () => {
				done = true;
				this.#watchers.delete(parentToolUseId);
			},
		});
		if (!done) this.#watchers.set(parentToolUseId, watcher);
	}

	#stopWatchers(): void {
		this.#pendingSubagents.clear();
		const active = [...this.#watchers.values()];
		this.#watchers.clear();
		for (const watcher of active) watcher.stop();
	}

	#emit(event: UiEvent): void {
		if (!this.#disposed || event.kind === "turn-cancelled") this.#deps.onEvent(event);
	}
}
