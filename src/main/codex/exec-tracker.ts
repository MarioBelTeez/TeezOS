import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { open, readFile, readdir, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { AgentRunStep, TaskEnd, UiEvent } from "../claude/events.ts";
import { codexRollouts } from "../sessions/transcript-file.ts";
import { parseExecCommand, type ExecCall } from "./exec-command.ts";
import { RolloutReader, type RolloutItem } from "./rollout.ts";

/**
 * Shows the agents a chat starts with `codex exec` as they work.
 *
 * The chat only sees a shell command, silent until it ends. Codex writes what
 * it does to a log of its own, so each command's log is found, read as it
 * grows, and told as `agent-run` / `agent-run-step` events among the chat's own.
 *
 * Nothing names the log a command opened: it is told by its time, folder, model
 * and above all its prompt. Where those leave a doubt no log is taken: a run
 * without steps is better than one showing another agent's.
 *
 * Polling is async. Only a command's end reads synchronously, and only what is
 * new, so that the run's end can go out before the event that ends the command.
 */

const POLL_MS = 500;
/** A log may look this much older than the command that opened it. */
const SLACK_MS = 2000;
/** A log that still shows no prompt after this long is judged without it. */
const NO_PROMPT_MS = 10_000;
/** How long a run is watched for signs of life after its command ended. */
const AFTERLIFE_MS = 60_000;
/** Lines written this soon after a kill are its last breath, not life. */
const LAST_BREATH_MS = 5000;
/** A run with no command to tell its end is over after this long without a line. */
const SILENT_MS = 30 * 60_000;
const CHUNK = 64 * 1024;
/** The most a command's end reads synchronously: the tail holds the end. */
const MAX_SYNC = 4 * 1024 * 1024;
const MAX_PROMPT_FILE = 1024 * 1024;
/** Shorter prompts are too alike to be compared by their letters only. */
const MIN_LETTERS = 12;
const MAX_LAST_LOOKUP = 100;

const SHELLS = new Set(["Bash", "PowerShell", "run_command"]);
const ROLLOUT = /^rollout-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-([0-9a-f-]{36})\.jsonl$/i;
const WINDOWS = process.platform === "win32";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const firstLine = (value: string): string => {
	const line = value.trim().split(/\r?\n/, 1)[0]!.trim();
	return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

/** A Codex chat names the shell with each command (`"…\\pwsh.exe" -Command '…'`): what that shell is given. */
function unwrapped(command: string): string {
	const match = /^\s*(?:"[^"\n]*?(?:pwsh|powershell|bash|zsh|sh)(?:\.exe)?"|[^\s"']*?(?:pwsh|powershell|bash|zsh|sh)(?:\.exe)?)\s+(?:-(?:NoProfile|NoLogo|NonInteractive)\s+)*-(?:Command|c|lc)\s+(?:'([\s\S]*)'|"([\s\S]*)")\s*$/i.exec(command);
	if (!match) return command;
	return match[1]?.replaceAll("'\\''", "'") ?? match[2]!.replace(/\\(["\\$`])/g, "$1");
}

/** A path as this system writes it: Git Bash has its own `/c/`, `/tmp` and `~`. */
function nativePath(path: string): string {
	if (/^~(?=[\\/]|$)/.test(path)) return homedir() + path.slice(1);
	if (!WINDOWS) return path;
	if (/^\/tmp(?=\/|$)/.test(path)) return tmpdir() + path.slice(4);
	return path.replace(/^\/([a-z])(?=\/|$)/i, "$1:");
}
function folderKey(path: string): string {
	const full = resolve(path.replace(/^\\\\\?\\/, ""));
	return WINDOWS ? full.toLowerCase() : full;
}

/** A prompt to compare: as written, and by its letters only, since shells change quotes, spaces and accents on the way. */
type Prompt = { readonly exact: string; readonly letters: string };
const promptOf = (value: string): Prompt => ({
	exact: value.replace(/\s+/g, " ").trim(),
	letters: value.replace(/[^a-z0-9]+/gi, "").toLowerCase(),
});

/** How surely a log is a call's. */
const NO = 0;
/** Nothing speaks against it, and it ran in the chat's own folder. */
const LIKELY = 1;
/** Its prompt is in the command, or in a file the command names. */
const COMMAND = 2;
const LETTERS = 3;
const EXACT = 4;

function samePrompt(own: Prompt, log: Prompt): number {
	// Given a prompt and piped text, Codex puts the text after it as <stdin>.
	if (own.exact === log.exact || log.exact.startsWith(`${own.exact} <stdin>`)) return EXACT;
	if (own.letters.length < MIN_LETTERS) return NO;
	return own.letters === log.letters || log.letters.startsWith(`${own.letters}stdin`) ? LETTERS : NO;
}

/** When a session began: its id is a UUIDv7, whose first 48 bits are the time; else the file's name, in local time. */
function createdAt(name: string): { readonly id: string; readonly at: number } | null {
	const match = ROLLOUT.exec(name);
	if (!match) return null;
	const [, year, month, day, hour, minute, second, id] = match as unknown as string[];
	const at = id![14] === "7" ? Number.parseInt(id!.slice(0, 8) + id!.slice(9, 13), 16) : new Date(+year!, +month! - 1, +day!, +hour!, +minute!, +second!, 999).getTime();
	return { id: id!.toLowerCase(), at };
}

/** A growing file, read on from where the last read ended, a whole line at a time. */
class Tail {
	#offset = 0;
	/** The start of a line whose end is not written yet. Kept as bytes: a character may be cut in two. */
	#partial: Buffer[] = [];

	constructor(readonly path: string) {}

	async read(take: (line: string) => void, more: () => boolean): Promise<void> {
		const file = await open(this.path, "r");
		try {
			while (more()) {
				const at = this.#offset;
				const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(CHUNK), 0, CHUNK, at);
				// Its command ended meanwhile, and that read these bytes already.
				if (this.#offset !== at || !more()) return;
				this.#lines(buffer.subarray(0, bytesRead), take);
				if (bytesRead < CHUNK) return;
			}
		} finally {
			await file.close();
		}
	}

	readSync(take: (line: string) => void): void {
		const file = openSync(this.path, "r");
		try {
			const size = fstatSync(file).size;
			if (size - this.#offset > MAX_SYNC) {
				// The line this lands in is broken, and the reader skips it.
				this.#partial = [];
				this.#offset = size - MAX_SYNC;
			}
			for (;;) {
				const buffer = Buffer.allocUnsafe(CHUNK);
				const count = readSync(file, buffer, 0, CHUNK, this.#offset);
				this.#lines(buffer.subarray(0, count), take);
				if (count < CHUNK) return;
			}
		} finally {
			closeSync(file);
		}
	}

	skipToEnd(): void {
		this.#offset = Math.max(this.#offset, statSync(this.path).size);
		this.#partial = [];
	}

	#lines(bytes: Buffer, take: (line: string) => void): void {
		this.#offset += bytes.length;
		const end = bytes.lastIndexOf(10);
		if (end < 0) {
			if (bytes.length > 0) this.#partial.push(bytes);
			return;
		}
		const whole = Buffer.concat([...this.#partial, bytes.subarray(0, end)]).toString("utf8");
		this.#partial = end + 1 < bytes.length ? [bytes.subarray(end + 1)] : [];
		for (const line of whole.split("\n")) if (line.trim()) take(line);
	}
}

/** One Codex session's log. Until a run owns it, what it says is kept. */
type Log = {
	readonly id: string;
	readonly created: number;
	readonly tail: Tail;
	reader: RolloutReader;
	run: Run | null;
	kept: RolloutItem[];
	/** Null until its first line is read. */
	exec: boolean | null;
	cwd: string;
	model: string;
	prompt: Prompt | null;
	/** It works, or ended: no prompt line is to come. */
	begun: boolean;
	ended: boolean;
	polls: number;
	/** The prompt files were read since its prompt was known. */
	compared: boolean;
};

type Command = {
	readonly chat: Chat;
	readonly toolUseId: string;
	readonly sessionId: string;
	readonly parent: string | null;
	readonly startedAt: number;
	/** Where the shell most likely is: the command's own folder, else the chat's. */
	readonly folder: string;
	readonly title: string;
	readonly letters: string;
	readonly calls: readonly ExecCall[];
	/** It may start more agents than `calls` says. */
	readonly open: boolean;
	/** The prompts written in the command. */
	readonly inline: ReadonlyMap<ExecCall, Prompt>;
	/** Files it names that may hold a prompt (`"$(cat x.md)"`), for the calls whose prompt is not known. */
	readonly hints: readonly string[];
	/** What was read in each file the command names, by its name there. */
	readonly files: Map<string, Prompt[]>;
	runs: Run[];
	count: number;
	background: boolean;
	over: boolean;
};

type Run = {
	readonly id: string;
	readonly chat: Chat;
	readonly parent: string | null;
	command: Command;
	call: ExecCall;
	title: string;
	/** Its title came from the command; else its prompt names it once known. */
	named: boolean;
	model: string;
	state: "running" | TaskEnd;
	startedAt: number;
	durationMs: number | null;
	background: boolean;
	log: Log | null;
	/** Set when the command's end stood in for the run's own: `from` is when a new line means it lives. */
	guess: { readonly at: number; readonly from: number } | null;
	/** Its command is over. */
	over: boolean;
	/** The turn was stopped: what it does next must first say it still runs. */
	again: boolean;
	polls: number;
	readonly tools: Set<string>;
	sent: string;
};

type Chat = {
	readonly cwd: string;
	readonly onEvent: (event: UiEvent) => void;
	readonly commands: Map<string, Command>;
	readonly runs: Run[];
	/** Subagents and other tasks, to know which work on after the turn. */
	readonly tasks: Map<string, { readonly parent: string | null; background: boolean }>;
	disposed: boolean;
};

export type ExecTrackerDeps = { readonly sessionsRoot: string; readonly now?: () => number; readonly pollMs?: number };
export type ExecTrackerChat = { push(event: UiEvent): void; dispose(): void };

export class ExecTracker {
	readonly #root: string;
	readonly #now: () => number;
	readonly #pollMs: number;
	readonly #chats = new Set<Chat>();
	/** The runs still followed or looked for, oldest first. */
	readonly #runs = new Set<Run>();
	/** Logs that may be some run's, by path. */
	readonly #logs = new Map<string, Log>();
	/** Logs that are a run's, and those that never can be. */
	readonly #claimed = new Set<string>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#polling = false;

	constructor(deps: ExecTrackerDeps) {
		this.#root = deps.sessionsRoot;
		this.#now = deps.now ?? Date.now;
		this.#pollMs = deps.pollMs ?? POLL_MS;
	}

	/** Wraps one chat's events: pass each through `push`; `dispose` when the chat closes. */
	chat(options: { readonly cwd: string; readonly onEvent: (event: UiEvent) => void }): ExecTrackerChat {
		const chat: Chat = { cwd: options.cwd, onEvent: options.onEvent, commands: new Map(), runs: [], tasks: new Map(), disposed: false };
		this.#chats.add(chat);
		const safely = (work: () => void): void => {
			if (chat.disposed) return;
			try {
				work();
			} catch {
				// Following a run must never cost the chat an event.
			}
		};
		return {
			push: (event) => {
				safely(() => this.#before(chat, event));
				options.onEvent(event);
				safely(() => this.#after(chat, event));
			},
			dispose: () => {
				chat.disposed = true;
				this.#chats.delete(chat);
				for (const run of chat.runs) this.#runs.delete(run);
				chat.commands.clear();
				if (this.#idle() && this.#timer) {
					clearTimeout(this.#timer);
					this.#timer = null;
				}
			},
		};
	}

	/** What must be known before the chat's event: how the runs it ends ended. */
	#before(chat: Chat, event: UiEvent): void {
		if (event.kind === "tool-end" && !event.launched) {
			this.#ended(chat, event.toolUseId, event.isError ? "failed" : "done");
		} else if (event.kind === "task-state" && event.state !== "running") {
			this.#ended(chat, event.toolUseId, event.state);
		} else if (event.kind === "turn-cancelled" || event.kind === "run-error") {
			this.#stopped(chat);
		}
	}

	#after(chat: Chat, event: UiEvent): void {
		if (event.kind === "tool-start") {
			if (SHELLS.has(event.name)) this.#started(chat, event);
			else if (event.parentToolUseId) chat.tasks.set(event.toolUseId, { parent: event.parentToolUseId, background: false });
		} else if ((event.kind === "tool-end" && event.launched) || (event.kind === "task-state" && event.state === "running")) {
			const command = chat.commands.get(event.toolUseId);
			if (command) command.background = true;
			else chat.tasks.set(event.toolUseId, { parent: chat.tasks.get(event.toolUseId)?.parent ?? null, background: true });
			for (const run of chat.runs) {
				if (run.over || run.state !== "running" || !this.#inBackground(run.command)) continue;
				run.background = true;
				this.#send(run);
			}
		}
	}

	#started(chat: Chat, event: Extract<UiEvent, { kind: "tool-start" }>): void {
		const source = unwrapped(text(event.input["command"]) || text(event.input["CommandLine"]));
		// Most commands are not Codex's: do not parse those.
		if (!/codex/i.test(source) || chat.commands.has(event.toolUseId)) return;
		const parsed = parseExecCommand(source);
		if (!parsed) return;
		const { calls } = parsed;
		const unknown = calls.some((call) => call.prompt === null && call.promptFile === null);
		const command: Command = {
			chat,
			toolUseId: event.toolUseId,
			sessionId: event.sessionId,
			parent: event.parentToolUseId,
			startedAt: this.#now(),
			folder: nativePath(text(event.input["cwd"]) || text(event.input["Cwd"]) || chat.cwd),
			title: firstLine(text(event.input["description"]) || text(event.input["toolSummary"])),
			letters: unknown ? promptOf(source).letters : "",
			calls,
			open: parsed.open,
			inline: new Map(calls.flatMap((call) => (call.prompt?.trim() ? [[call, promptOf(call.prompt)] as const] : []))),
			hints: unknown ? promptFiles(source) : [],
			files: new Map(),
			runs: [],
			count: 0,
			background: false,
			over: false,
		};
		chat.commands.set(event.toolUseId, command);
		for (const call of calls) this.#call(command, call);
		// A log judged for others may be this command's.
		for (const log of this.#logs.values()) log.compared = false;
		void this.#loadFiles(command, []);
		this.#schedule();
	}

	#call(command: Command, call: ExecCall): void {
		if (call.kind !== "resume") {
			this.#send(this.#newRun(command, call));
			return;
		}
		// `codex exec a && codex exec resume --last b`: one agent, whose log simply goes on.
		if (call.resumeLast && command.runs.some((run) => run.call.cwd === call.cwd)) return;
		const known = this.#known(command, call);
		if (known) {
			this.#wake(known, command, call);
			return;
		}
		const run = this.#newRun(command, call);
		this.#send(run);
		void this.#findSession(run, command, call).catch(() => undefined);
	}

	#newRun(command: Command, call: ExecCall): Run {
		const base = command.title || firstLine(call.prompt ?? "");
		command.count += 1;
		const run: Run = {
			id: `codex-${randomUUID()}`,
			chat: command.chat,
			parent: command.parent,
			command,
			call,
			title: (base || "Codex run") + (command.count > 1 ? ` (${command.count})` : ""),
			named: base !== "",
			model: call.model,
			state: "running",
			startedAt: command.startedAt,
			durationMs: null,
			background: this.#inBackground(command),
			log: null,
			guess: null,
			over: false,
			again: false,
			polls: 0,
			tools: new Set(),
			sent: "",
		};
		command.runs.push(run);
		command.chat.runs.push(run);
		this.#runs.add(run);
		return run;
	}

	/** The run of this chat that a resume goes on with. */
	#known(command: Command, call: ExecCall): Run | null {
		const logged = command.chat.runs.filter((run) => run.log !== null);
		if (call.resumeId) return logged.find((run) => run.log?.id === call.resumeId?.toLowerCase()) ?? null;
		if (!call.resumeLast) return null;
		const folder = folderKey(folderOf(command, call));
		return logged.filter((run) => run.log && folderKey(run.log.cwd) === folder).sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
	}

	#wake(run: Run, command: Command, call: ExecCall): void {
		this.#closeTools(run);
		Object.assign(run, { command, call, state: "running", startedAt: command.startedAt, durationMs: null, background: this.#inBackground(command), guess: null, over: false, again: false, polls: 0 });
		if (call.model) run.model = call.model;
		if (!command.runs.includes(run)) command.runs.push(run);
		this.#runs.add(run);
		const log = run.log;
		if (log) {
			log.reader = new RolloutReader();
			try {
				log.tail.skipToEnd();
			} catch {
				// The file is gone: a run with a timer and no steps.
			}
		}
		this.#send(run);
	}

	/** The log of a session this chat did not start, from its present end. */
	async #findSession(run: Run, command: Command, call: ExecCall): Promise<void> {
		const folder = folderKey(folderOf(command, call));
		let looked = 0;
		for await (const path of codexRollouts(this.#root)) {
			const made = createdAt(basename(path));
			if (!made) continue;
			const log = newLog(path, made.id, made.at);
			if (call.resumeId) {
				if (made.id !== call.resumeId.toLowerCase()) continue;
			} else {
				if (!call.resumeLast || ++looked > MAX_LAST_LOOKUP) return;
				await log.tail.read((line) => this.#take(log, line), () => log.exec === null).catch(() => undefined);
				if (!log.cwd || folderKey(log.cwd) !== folder) continue;
			}
			if (run.log || run.over || run.command !== command || run.chat.disposed) return;
			log.tail.skipToEnd();
			Object.assign(log, { reader: new RolloutReader(), kept: [], cwd: log.cwd || folder, run });
			this.#claimed.add(path);
			run.log = log;
			return;
		}
	}

	#inBackground(command: Command): boolean {
		if (command.background) return true;
		const seen = new Set<string>();
		for (let id = command.parent; id && !seen.has(id); ) {
			seen.add(id);
			const task = command.chat.tasks.get(id);
			if (task?.background) return true;
			id = task?.parent ?? null;
		}
		return false;
	}

	/** A call ended: a command and its runs, or a task and what its subagent still ran. */
	#ended(chat: Chat, toolUseId: string, result: TaskEnd): void {
		const command = chat.commands.get(toolUseId);
		if (command) {
			this.#finish(command, result);
			return;
		}
		// A subagent's commands in the background tell their own end.
		const under = (id: string | null, depth = 0): boolean => id !== null && depth < 20 && (id === toolUseId || under(chat.tasks.get(id)?.parent ?? null, depth + 1));
		for (const each of [...chat.commands.values()]) if (!each.background && under(each.parent)) this.#finish(each, result);
		chat.tasks.delete(toolUseId);
	}

	/** Stop, or the turn failed: its own runs are over, those in the background may work on. */
	#stopped(chat: Chat): void {
		for (const command of [...chat.commands.values()]) if (!this.#inBackground(command)) this.#finish(command, "cancelled");
		const now = this.#now();
		for (const run of chat.runs) {
			if (run.state === "running") run.again = true;
			// Stop ends the command with an error first, which looked like a failure.
			else if (run.state === "failed" && run.guess && !run.background && now - run.guess.at < LAST_BREATH_MS) {
				run.state = "cancelled";
				this.#send(run);
			}
		}
	}

	#finish(command: Command, result: TaskEnd): void {
		command.over = true;
		command.chat.commands.delete(command.toolUseId);
		const runs = command.runs.filter((run) => run.command === command);
		try {
			if (runs.some(isLooking)) this.#lookNow(command, runs);
			for (const run of runs) if (run.log) run.log.tail.readSync((line) => this.#take(run.log!, line));
		} catch {
			// What was read until now decides.
		}
		for (const run of command.runs.filter((each) => each.command === command)) {
			run.over = true;
			run.polls = 0;
			if (run.state === "running") {
				const now = this.#now();
				// A command that ended well may have left it working; one that was stopped did not mean to.
				run.guess = { at: now, from: result === "done" ? now : now + LAST_BREATH_MS };
				run.state = run.log && result === "done" ? "failed" : result;
				this.#closeTools(run);
				this.#send(run);
			}
			if (!run.guess || (!run.log && (result !== "done" || run.call.kind === "resume"))) this.#runs.delete(run);
		}
	}

	/** The command is over and a run of it has no log yet: look once more, at once. */
	#lookNow(command: Command, runs: readonly Run[]): void {
		for (const dir of this.#days()) {
			let names: string[];
			try {
				names = readdirSync(dir);
			} catch {
				continue;
			}
			this.#consider(dir, names);
		}
		for (const log of this.#logs.values()) {
			try {
				if (!this.#settled(log) || !log.ended) log.tail.readSync((line) => this.#take(log, line));
			} catch {
				// Unreadable: as if it were not there.
			}
		}
		for (const [name, path] of this.#filesOf(command, [...this.#logs.values()])) {
			try {
				if (statSync(path).size <= MAX_PROMPT_FILE) keepFile(command, name, readFileSync(path, "utf8"));
			} catch {
				// Not there: another way to tell must do.
			}
		}
		this.#match();
		// Several logs could be this command's, but only the one that ended with it is.
		const waiting = runs.filter(isLooking);
		const ended = [...this.#logs.values()].filter((log) => log.exec && log.ended && waiting.some((run) => this.#grade(run.command, run.call, log) === LIKELY));
		if (ended.length <= waiting.length) ended.sort(byCreation).forEach((log, i) => this.#claim(waiting[i]!, log));
	}

	#idle(): boolean {
		if (this.#runs.size > 0) return false;
		for (const chat of this.#chats) if (chat.commands.size > 0) return false;
		return true;
	}

	#schedule(): void {
		if (this.#timer || this.#polling || this.#idle()) return;
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.#polling = true;
			void this.#poll()
				.catch(() => undefined)
				.finally(() => {
					this.#polling = false;
					this.#schedule();
				});
		}, this.#pollMs);
		this.#timer.unref?.();
	}

	async #poll(): Promise<void> {
		if (this.#seekers().length > 0) await this.#look();
		else this.#logs.clear();

		await Promise.all(
			[...this.#runs].map(async (run) => {
				const log = run.log;
				if (log) await log.tail.read((line) => this.#take(log, line), () => !run.chat.disposed && this.#runs.has(run)).catch(() => undefined);
			}),
		);

		// Counted in polls, not by the clock: a PC that slept did not wait.
		for (const run of this.#runs) {
			if (!run.over) continue;
			run.polls += 1;
			const silent = run.polls * this.#pollMs;
			if (run.state === "running" && silent > SILENT_MS) {
				run.state = "failed";
				this.#closeTools(run);
				this.#send(run);
				this.#runs.delete(run);
			} else if (run.state !== "running" && (!run.guess || silent > AFTERLIFE_MS)) this.#runs.delete(run);
		}
	}

	/** Look for the logs of the runs that lack one. */
	async #look(): Promise<void> {
		for (const dir of this.#days()) this.#consider(dir, await readdir(dir).catch(() => []));
		await Promise.all(
			[...this.#logs.values()].map(async (log) => {
				log.polls += 1;
				// Once it shows whose it is, the rest can wait for the run that takes it.
				await log.tail.read((line) => this.#take(log, line), () => log.run === null && log.exec !== false && !this.#settled(log)).catch(() => undefined);
			}),
		);
		const fresh = [...this.#logs.values()].filter((log) => log.prompt && !log.compared);
		if (fresh.length > 0) {
			for (const log of fresh) log.compared = true;
			await Promise.all(this.#seekers().map((command) => this.#loadFiles(command, fresh)));
		}
		this.#match();
	}

	/** The commands that may still open a log. */
	#seekers(): Command[] {
		const commands = new Set([...this.#runs].filter(isLooking).map((run) => run.command));
		for (const chat of this.#chats) for (const command of chat.commands.values()) if (command.open) commands.add(command);
		return [...commands];
	}

	/** The day folders (local time) a log looked for can be in. */
	#days(): string[] {
		const now = this.#now();
		const since = Math.min(now, ...this.#seekers().map((command) => command.startedAt)) - SLACK_MS;
		const days = [since, now - 86_400_000, now].filter((at) => at >= since).map((at) => {
			const day = new Date(at);
			return join(this.#root, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
		});
		return [...new Set(days)];
	}

	/** Keep the logs young enough to be some seeker's, by name alone: a day can hold hundreds. */
	#consider(dir: string, names: readonly string[]): void {
		const since = Math.min(...this.#seekers().map((command) => command.startedAt)) - SLACK_MS;
		for (const [path, log] of this.#logs) if (log.created < since) this.#logs.delete(path);
		for (const name of names) {
			const made = createdAt(name);
			const path = join(dir, name);
			if (made && made.at >= since && !this.#claimed.has(path) && !this.#logs.has(path)) this.#logs.set(path, newLog(path, made.id, made.at));
		}
	}

	#settled(log: Log): boolean {
		return log.exec !== null && (log.prompt !== null || log.begun || log.polls * this.#pollMs > NO_PROMPT_MS);
	}

	/** The files whose text may be a prompt of this command, under each folder a relative name may mean. */
	#filesOf(command: Command, logs: readonly Log[]): (readonly [name: string, path: string])[] {
		const names = new Set([...command.calls.flatMap((call) => (call.promptFile ? [call.promptFile] : [])), ...command.hints]);
		const folders = new Set([command.folder, ...command.calls.map((call) => folderOf(command, call)), ...logs.flatMap((log) => (log.cwd ? [log.cwd] : []))]);
		return [...names].flatMap((name) => [...new Set([...folders].map((folder) => resolve(folder, nativePath(name))))].map((path) => [name, path] as const));
	}

	async #loadFiles(command: Command, logs: readonly Log[]): Promise<void> {
		await Promise.all(
			this.#filesOf(command, logs).map(async ([name, path]) => {
				try {
					if ((await stat(path)).size <= MAX_PROMPT_FILE) keepFile(command, name, await readFile(path, "utf8"));
				} catch {
					// Not there, or not yet: the command may write it first.
				}
			}),
		);
	}

	/** Could the log be this call's at all: its time, model and folder do not say otherwise. */
	#possible(command: Command, call: ExecCall, log: Log): boolean {
		if (log.exec !== true || log.created < command.startedAt - SLACK_MS) return false;
		if (call.model && log.model && call.model.toLowerCase() !== log.model.toLowerCase()) return false;
		// A `~1` short name or a Git Bash mount cannot be compared.
		if (!call.cwd || !log.cwd || /~\d/.test(call.cwd) || (WINDOWS && /^\/(?!tmp\b|[a-z](?:\/|$))/i.test(call.cwd))) return true;
		return folderKey(folderOf(command, call)) === folderKey(log.cwd);
	}

	#grade(command: Command, call: ExecCall, log: Log): number {
		if (!this.#possible(command, call, log)) return NO;
		const own = ownPrompts(command, call);
		const prompt = log.prompt;
		if (own.length > 0) return prompt ? Math.max(...own.map((each) => samePrompt(each, prompt))) : NO;
		if (prompt && prompt.letters.length >= MIN_LETTERS) {
			const holds = (name: string): boolean => (command.files.get(name) ?? []).some((file) => samePrompt(file, prompt) || (file.letters.length >= MIN_LETTERS && prompt.letters.includes(file.letters)));
			const hint = command.hints.findIndex(holds);
			if (hint >= 0) {
				// As many files as calls without a prompt: each call has its own.
				const unknown = command.calls.filter((each) => ownPrompts(command, each).length === 0);
				return unknown.length === command.hints.length && unknown[hint] !== call ? NO : COMMAND;
			}
			if (command.letters.includes(prompt.letters)) return COMMAND;
		}
		return log.cwd && folderKey(folderOf(command, call)) === folderKey(log.cwd) ? LIKELY : NO;
	}

	/** Give each log to the run it surely belongs to, the surest first. */
	#match(): void {
		const grade = (run: Run, log: Log): number => this.#grade(run.command, run.call, log);
		// A run whose command is over comes last: only a sure log brings it back.
		const waiting = (): Run[] => [...this.#runs].filter(isLooking).sort((a, b) => Number(a.over) - Number(b.over));
		const free = (): Log[] => [...this.#logs.values()].filter((log) => log.exec === true).sort(byCreation);
		const settled = (): Log[] => free().filter((log) => this.#settled(log));

		for (const level of [EXACT, LETTERS, COMMAND]) {
			for (const log of settled()) {
				const fits = waiting().filter((run) => grade(run, log) === level);
				// The same prompt twice: the logs go in their order, so an earlier one must be known first.
				if (fits.length > 1 && free().some((other) => other.created < log.created && !this.#settled(other))) continue;
				if (fits[0]) this.#claim(fits[0], log);
			}
		}

		for (const log of settled()) {
			const runs = waiting();
			const fits = runs.filter((run) => !run.over && grade(run, log) === LIKELY);
			const command = fits[0]?.command;
			if (!command || fits.some((run) => run.command !== command)) continue;
			// It shows no prompt, and someone waits for one: it may be theirs.
			if (!log.prompt && runs.some((run) => ownPrompts(run.command, run.call).length > 0 && this.#possible(run.command, run.call, log))) continue;
			// More logs than runs: one is somebody else's, and nothing tells which.
			const rivals = free().filter((other) => fits.some((run) => (this.#settled(other) ? grade(run, other) === LIKELY : this.#possible(command, run.call, other))));
			if (command.open || rivals.length <= fits.length) this.#claim(fits[0]!, log);
		}

		for (const log of settled()) {
			if (waiting().some((run) => grade(run, log) > NO)) continue;
			const offers = this.#seekers()
				.filter((command) => command.open && !command.over)
				.flatMap((command) => command.calls.filter((call) => call.kind !== "resume").map((call) => ({ command, call, level: this.#grade(command, call, log) })))
				.filter((offer) => offer.level > NO)
				.sort((a, b) => b.level - a.level);
			const best = offers[0];
			if (!best || (best.level === LIKELY && offers.some((offer) => offer.command !== best.command))) continue;
			const run = this.#newRun(best.command, best.call);
			run.startedAt = log.created;
			this.#claim(run, log);
		}
	}

	#claim(run: Run, log: Log): void {
		this.#logs.delete(log.tail.path);
		this.#claimed.add(log.tail.path);
		run.log = log;
		log.run = run;
		if (log.model) run.model = log.model;
		const kept = log.kept;
		log.kept = [];
		if (!run.sent) this.#send(run);
		for (const item of kept) this.#apply(run, item);
	}

	#take(log: Log, line: string): void {
		for (const item of log.reader.push(line)) {
			if (item.type === "meta" && log.exec === null) {
				log.exec = item.exec;
				log.cwd = item.cwd;
				if (!item.exec && this.#logs.delete(log.tail.path)) this.#claimed.add(log.tail.path);
			} else if (item.type === "model") log.model = item.model;
			else if (item.type === "prompt") log.prompt ??= promptOf(item.text);
			else if (item.type === "step") log.begun = true;
			log.ended = item.type === "ended" || (log.ended && item.type !== "started");
			log.begun ||= log.ended;
			if (log.run) this.#apply(log.run, item);
			else log.kept.push(item);
		}
	}

	#apply(run: Run, item: RolloutItem): void {
		if (run.chat.disposed || item.type === "meta") return;
		run.polls = 0;
		if (item.type === "model") run.model = item.model;
		else if (item.type === "prompt") {
			const name = run.named ? "" : firstLine(item.text);
			if (name) run.title = name;
			run.named = true;
		} else if (item.type === "ended") {
			if (run.state !== "running" && !run.guess) return;
			run.state = item.state;
			run.durationMs = item.durationMs;
			run.guess = null;
			run.again = false;
			this.#closeTools(run);
		} else {
			if (run.guess) {
				if (item.at < run.guess.from) {
					// Read late: when it began is still worth knowing.
					if (item.type === "started") {
						run.startedAt = item.at;
						this.#send(run);
					}
					return;
				}
				// Its command is over and it still works.
				run.guess = null;
				run.state = "running";
				run.background = true;
			} else if (run.state !== "running") {
				// The same command resumed it. Any other way it is not this chat's doing.
				if (item.type !== "started" || run.over) return;
				run.state = "running";
			}
			if (item.type === "started") {
				run.startedAt = item.at;
				run.durationMs = null;
			}
		}
		if (run.again && run.state === "running") {
			run.again = false;
			run.sent = "";
		}
		this.#send(run);
		if (item.type === "step") this.#step(run, item.step);
	}

	#step(run: Run, step: AgentRunStep): void {
		if (step.type === "tool-start") run.tools.add(step.id);
		if (step.type === "tool-end") run.tools.delete(step.id);
		this.#emit(run, { kind: "agent-run-step", sessionId: run.command.sessionId, runId: run.id, step });
	}

	/** A run that was cut off leaves the tool it was in open. */
	#closeTools(run: Run): void {
		for (const id of [...run.tools]) this.#step(run, { type: "tool-end", id, isError: true });
	}

	/** Tell the run as it is now, unless that was said already. */
	#send(run: Run): void {
		const event: UiEvent = {
			kind: "agent-run",
			sessionId: run.command.sessionId,
			runId: run.id,
			agent: "codex",
			parentToolUseId: run.parent,
			title: run.title,
			model: run.model,
			state: run.state,
			startedAt: run.startedAt,
			background: run.background,
			...(run.state !== "running" && run.durationMs !== null ? { durationMs: run.durationMs } : {}),
		};
		const said = JSON.stringify(event);
		if (said === run.sent) return;
		run.sent = said;
		this.#emit(run, event);
	}

	#emit(run: Run, event: UiEvent): void {
		if (!run.chat.disposed) run.chat.onEvent(event);
	}
}

const isLooking = (run: Run): boolean => run.log === null && run.call.kind !== "resume";
const byCreation = (a: Log, b: Log): number => a.created - b.created;

function newLog(path: string, id: string, created: number): Log {
	return { id, created, tail: new Tail(path), reader: new RolloutReader(), run: null, kept: [], exec: null, cwd: "", model: "", prompt: null, begun: false, ended: false, polls: 0, compared: false };
}

const folderOf = (command: Command, call: ExecCall): string => (call.cwd ? resolve(command.folder, nativePath(call.cwd)) : command.folder);

/** What the call asked, when it can be known. A review's prompt is written by Codex. */
function ownPrompts(command: Command, call: ExecCall): readonly Prompt[] {
	if (call.kind === "review") return [];
	const inline = command.inline.get(call);
	if (inline) return [inline];
	return (call.promptFile && command.files.get(call.promptFile)) || [];
}

function keepFile(command: Command, name: string, content: string): void {
	const prompt = promptOf(content.replace(/^\uFEFF/, ""));
	const kept = command.files.get(name) ?? [];
	// The command may write the file itself: what it held before counts too.
	if (prompt.exact && !kept.some((each) => each.exact === prompt.exact)) command.files.set(name, [...kept, prompt]);
}

/** Text files a command names: `"$(cat task.md)"`, `Get-Content 'my task.txt' | codex exec -`. */
function promptFiles(source: string): string[] {
	const names = source.slice(0, 20_000).matchAll(/"([^"\n$]{1,260}\.(?:md|txt|prompt))"|'([^'\n]{1,260}\.(?:md|txt|prompt))'|([^\s"'`|<>()=;&$]{1,260}\.(?:md|txt|prompt))(?!\w)/gi);
	return [...new Set([...names].map((match) => match[1] ?? match[2] ?? match[3] ?? ""))].slice(0, 8);
}
