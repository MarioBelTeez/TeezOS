import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { open, readFile, readdir, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import type { AgentRunStep, TaskEnd, UiEvent } from "../claude/events.ts";
import { codexRollouts } from "../sessions/transcript-file.ts";
import { parseExecCommand, type ExecCall } from "./exec-command.ts";
import { lettersIn, likeness, matchOf, MIN_LETTERS, plainOf, promptOf, type Prompt } from "./prompt.ts";
import { RolloutReader, type RolloutItem } from "./rollout.ts";

/**
 * Shows the agents a chat starts with `codex exec` as they work.
 *
 * The chat only sees a shell command, silent until it ends. Codex writes what
 * it does to a log of its own, so each command's log is found, read as it
 * grows, and told as `agent-run` / `agent-run-step` events among the chat's own.
 *
 * Nothing names the log a command opened, and the user's own terminal writes
 * its logs in the same place. So a log is taken on proof: its prompt is the
 * command's. A resumed session is shown from the turn that asks what the
 * command asks. Where a doubt is left no log is taken: a run without steps is
 * better than one showing another agent's.
 *
 * Reading is async, except when a command ends: then what is new in the logs
 * its runs own is read at once, so that a run's end goes out before the event
 * that ends its command.
 */

const POLL_MS = 500;
/** The chat tells of a command before the shell runs it: its log is younger, but for the clock's grain. */
const SLACK_MS = 250;
/** A log that still shows no prompt after this long may have none (a review). */
const NO_PROMPT_MS = 10_000;
/** Without proof, only a log opened this soon after the command can be its own. */
const SOON_MS = 10_000;
/** How long a run is watched for a log or signs of life after its command ended. */
const AFTERLIFE_MS = 60_000;
/** Lines written this soon after a kill are its last breath, not life. */
const LAST_BREATH_MS = 5000;
/** Stop ends a command with an error first, this long before it is told at most. */
const STOP_MS = 2000;
/** When a command may have left its run working: how long a silence says it did not. */
const GRACE_MS = 5000;
/** A run its command left behind is over after this long without a line. */
const SILENT_MS = 30 * 60_000;
const CHUNK = 64 * 1024;
/** The most one event may read synchronously, over all its logs: their tails hold the end. */
const MAX_SYNC = 2 * 1024 * 1024;
const MAX_PROMPT_FILE = 1024 * 1024;
/** How far back a resumed session is read: its new turn may have begun before its log was found. */
const RESUME_BACK = 256 * 1024;
/** What a prompt file held when it was first read, and since: a loop may write it again and again. */
const MAX_VERSIONS = 20;
const MAX_LAST_LOOKUP = 100;
/** Turns whose owner is remembered: a resumed session is read by each run that waits for its own. */
const MAX_TURNS = 1000;
/** Finished runs a chat remembers, for a resume. */
const MAX_FINISHED = 200;

const SHELLS = new Set(["Bash", "PowerShell", "run_command"]);
const ROLLOUT = /^rollout-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-([0-9a-f-]{36})\.jsonl$/i;
const WINDOWS = process.platform === "win32";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** A copy of its own: a slice would keep the whole text it was cut from in memory. */
const copied = (value: string): string => Buffer.from(value, "utf8").toString("utf8");
const firstLine = (value: string): string => {
	const line = value.trim().split(/\r?\n/, 1)[0]!.trim();
	return copied(line.length > 60 ? `${line.slice(0, 59)}…` : line);
};

/** A path as this system writes it: Git Bash has its own `/c/`, `/tmp` and `~`. */
function nativePath(path: string): string {
	if (/^~(?=[\\/]|$)/.test(path)) return homedir() + path.slice(1);
	if (!WINDOWS) return path;
	if (/^\/tmp(?=\/|$)/.test(path)) return tmpdir() + path.slice(4);
	return path.replace(/^\/([a-z])(?=\/|$)/i, "$1:");
}
/** One folder can have several names (a link, a short name): what each stands for. */
const realFolders = new Map<string, string>();
function folderKey(path: string): string {
	const full = resolve(path.replace(/^\\\\\?\\/, ""));
	let real = realFolders.get(full);
	if (real === undefined) {
		try {
			real = isRemote(full) ? full : realpathSync.native(full);
		} catch {
			// Not there, or not yet.
			return WINDOWS ? full.toLowerCase() : full;
		}
		if (realFolders.size >= 500) realFolders.clear();
		realFolders.set(full, real);
	}
	return WINDOWS ? real.toLowerCase() : real;
}
/** Names a folder by itself, in words that can be compared: not a `~1` short name or a Git Bash mount. */
const isPlace = (path: string): boolean => isAbsolute(path) && !/~\d/.test(path) && !(WINDOWS && /^[\\/](?![\\/])/.test(path));
/** On another computer (or a device): only to look there would sign in to it, and the command may not be approved yet. */
const isRemote = (path: string): boolean => WINDOWS && /^[\\/]{2}/.test(path);

/** How a log was proved to be a call's. */
type Proof = {
	/** 3 the prompt as written, 2 as a shell left it, 1 found in the command, or the command's words in it. */
	readonly level: number;
	/** All of the prompt is known and the same: only a twin of the call could have it too. */
	readonly whole: boolean;
	/** It is what the prompt file held when the command started, not what was written there since. */
	readonly first: boolean;
	/** Only the words around its variables are known: another command could have asked it too. */
	readonly partial?: true;
};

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
		if (!more()) return;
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

	/** Read the rest at once, or its last `most` bytes. */
	readSync(take: (line: string) => void, most: number): void {
		const file = openSync(this.path, "r");
		try {
			const size = fstatSync(file).size;
			if (size - this.#offset > most) {
				// The line this lands in is broken, and the reader skips it.
				this.#partial = [];
				this.#offset = size - most;
			}
			while (this.#offset < size) {
				const wanted = Math.min(CHUNK, size - this.#offset);
				const buffer = Buffer.allocUnsafe(wanted);
				const count = readSync(file, buffer, 0, wanted, this.#offset);
				if (count === 0) return;
				this.#lines(buffer.subarray(0, count), take);
			}
		} finally {
			closeSync(file);
		}
	}

	/** Go on from the end, or `back` bytes before it: the line that lands in is broken, and the reader skips it. */
	skipToEnd(back = 0): void {
		this.#offset = Math.max(this.#offset, statSync(this.path).size - back);
		this.#partial = [];
	}

	/** Let go of a half line that will not be finished. */
	rest(): void {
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
	reader: RolloutReader | null;
	run: Run | null;
	kept: RolloutItem[];
	/** Null until its first line is read. */
	exec: boolean | null;
	review: boolean;
	cwd: string;
	model: string;
	/** "" until its log tells it. */
	effort: string;
	prompt: Prompt | null;
	/** It works, or ended: no prompt line is to come. */
	begun: boolean;
	polls: number;
	/** The prompt files were read since its prompt was known. */
	compared: boolean;
	/** Two commands could have opened it, and nothing tells which: neither takes it without proof. */
	contested: boolean;
	/** Two chats asked the very same: neither takes it at all. */
	disputed: boolean;
	/** Another chat resumed the session: what is written now is that one's. */
	lost: boolean;
};

/** Whether a command that ended well can have left its run working (`codex exec … &`). */
type Leaves = "no" | "maybe" | "yes";

type Command = {
	readonly chat: Chat;
	readonly toolUseId: string;
	readonly sessionId: string;
	readonly parent: string | null;
	readonly startedAt: number;
	/** The turn of the chat it was started in. */
	readonly turn: number;
	/** Where the shell is: as the event says, else the chat's folder, which is a guess. */
	readonly folder: string;
	/** The event named the folder, and the command does not leave it in a way that could not be read. */
	readonly settledIn: boolean;
	/** It leaves the folder in a way that could not be read: `cd "$dir"`. */
	readonly roams: boolean;
	readonly title: string;
	/** It may start more agents than `calls` says. */
	readonly open: boolean;
	readonly leaves: Leaves;
	calls: readonly ExecCall[];
	/** The rest serves to know its logs by, and is dropped once none is looked for. The command as a prompt is compared; "" when each prompt is known. */
	source: string;
	readonly inline: Map<ExecCall, Prompt>;
	/** The fixed words of a prompt with variables in it. */
	readonly parts: Map<ExecCall, readonly string[]>;
	/** Files it names that may hold a prompt: `"$(cat x.md)"`. */
	hints: readonly string[];
	/** It can pipe something to Codex. */
	readonly pipes: boolean;
	/** What was read in the files the command may mean, by their path, oldest first. */
	readonly files: Map<string, Prompt[]>;
	runs: Run[];
	count: number;
	background: boolean;
	/** Its turn ended and it did not. */
	outlived: boolean;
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
	/** "" until its log tells it. */
	effort: string;
	state: "running" | TaskEnd;
	startedAt: number;
	durationMs: number | null;
	background: boolean;
	log: Log | null;
	/** Set when the command's end stood in for the run's own: `from` is when a new line means it lives. */
	guess: { readonly at: number; readonly from: number } | null;
	/** Its command is over, since then. */
	over: boolean;
	overAt: number;
	/** Once over: the silence after which it is let go, or first called ended. */
	patience: number;
	/** How many times its own command still resumes it, and what it asks then. */
	resumes: number;
	nexts: Ask[];
	/** It resumes a session: until the turn is there that asks what it asks, the log tells of others' work. */
	gate: Gate | null;
	/** Its turn began. */
	begun: boolean;
	/** The turn was stopped: what it does next must first say it still runs. */
	again: boolean;
	polls: number;
	readonly tools: Set<string>;
	sent: string;
};

/** What a resume asks: in the command, whole or by its fixed words, in a file, or not known. */
type Ask = { readonly prompt: Prompt | null; readonly parts: readonly string[] | null; readonly file: string | null };

type Gate = {
	readonly asks: readonly Ask[];
	/** The command can pipe something to Codex. */
	readonly pipes: boolean;
	readonly since: number;
	/** What the newest turn said until now. */
	turn: RolloutItem[];
};

/** A log on the disk, by its name. */
type Session = { readonly path: string; readonly made: { readonly id: string; readonly at: number } };

type Chat = {
	readonly cwd: string;
	readonly onEvent: (event: UiEvent) => void;
	readonly commands: Map<string, Command>;
	runs: Run[];
	/** Subagents and other tasks, to know which work on after the turn. */
	readonly tasks: Map<string, { readonly parent: string | null; background: boolean }>;
	turn: number;
	/** Runs the event now being forwarded closes in the tree, though they work on. */
	surviving: Run[];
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
	/** Logs that are a run's, and those that never can be, with when they were opened. */
	readonly #claimed = new Map<string, number>();
	/** Whose each turn of a session is, by the session and when it began; null when two chats asked the very same. */
	readonly #turns = new Map<string, Run | null>();
	/** Commands that are over, but may have left agents working whose logs are yet to come: for how many polls. */
	readonly #lingering = new Map<Command, number>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#polling = false;

	constructor(deps: ExecTrackerDeps) {
		this.#root = deps.sessionsRoot;
		this.#now = deps.now ?? Date.now;
		this.#pollMs = deps.pollMs ?? POLL_MS;
	}

	/** Wraps one chat's events: pass each through `push`; `dispose` when the chat closes. */
	chat(options: { readonly cwd: string; readonly onEvent: (event: UiEvent) => void }): ExecTrackerChat {
		const chat: Chat = { cwd: options.cwd, onEvent: options.onEvent, commands: new Map(), runs: [], tasks: new Map(), turn: 0, surviving: [], disposed: false };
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
				for (const command of [...this.#lingering.keys()]) if (command.chat === chat) this.#lingering.delete(command);
				chat.runs = [];
				chat.commands.clear();
				if (this.#seekers().length === 0) this.#logs.clear();
				if (this.#idle() && this.#timer) {
					clearTimeout(this.#timer);
					this.#timer = null;
				}
			},
		};
	}

	/** What must be told before the chat's event: how the runs it ends ended, and which ones work on. */
	#before(chat: Chat, event: UiEvent): void {
		if (event.kind === "tool-end" && !event.launched) {
			this.#ended(chat, event.toolUseId, event.isError ? "failed" : "done");
		} else if (event.kind === "task-state" && event.state !== "running") {
			this.#ended(chat, event.toolUseId, event.state);
		} else if (event.kind === "turn-end") {
			// Codex lets a command go on after the turn that started it.
			for (const command of chat.commands.values()) command.outlived = true;
			this.#tellBackground(chat);
			chat.turn += 1;
		} else if (isStop(event)) {
			this.#stopped(chat, event.kind === "run-error" && event.reason === "codex-exited");
			chat.turn += 1;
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
			this.#tellBackground(chat);
		}
		for (const run of chat.surviving.splice(0)) {
			run.again = false;
			run.sent = "";
			this.#send(run);
		}
	}

	#tellBackground(chat: Chat): void {
		for (const run of chat.runs) {
			if (run.over || run.state !== "running" || !this.#inBackground(run.command)) continue;
			run.background = true;
			this.#send(run);
		}
	}

	#started(chat: Chat, event: Extract<UiEvent, { kind: "tool-start" }>): void {
		const source = text(event.input["command"]) || text(event.input["CommandLine"]);
		// Most commands are not Codex's: do not parse those.
		if (!/codex/i.test(source) || chat.commands.has(event.toolUseId)) return;
		const parsed = parseExecCommand(source);
		if (!parsed) return;
		const { calls } = parsed;
		const unknown = calls.some((call) => call.kind === "review" || (call.prompt === null && call.promptFile === null));
		const told = nativePath(text(event.input["cwd"]) || text(event.input["Cwd"]));
		const roams = movesUnread(source, calls);
		const command: Command = {
			chat,
			toolUseId: event.toolUseId,
			sessionId: event.sessionId,
			parent: event.parentToolUseId,
			startedAt: this.#now(),
			turn: chat.turn,
			folder: told ? resolve(chat.cwd, told) : chat.cwd,
			settledIn: isPlace(told) && !roams,
			roams,
			title: firstLine(text(event.input["description"]) || text(event.input["toolSummary"])),
			open: parsed.open,
			leaves: leavesRunning(source),
			calls,
			source: unknown ? plainOf(source) : "",
			// A review's prompt is written by Codex.
			inline: new Map(calls.flatMap((call) => (call.kind !== "review" && call.prompt?.trim() ? [[call, promptOf(call.prompt)] as const] : []))),
			parts: new Map(calls.flatMap((call) => (call.promptParts ? [[call, call.promptParts.map(plainOf)] as const] : []))),
			hints: unknown || source.includes("|") ? promptFiles(source) : [],
			pipes: PIPES.test(source),
			files: new Map(),
			runs: [],
			count: 0,
			background: false,
			outlived: false,
			over: false,
		};
		chat.commands.set(event.toolUseId, command);
		for (const call of calls) this.#call(command, call);
		// A log judged for others may be this command's.
		for (const log of this.#logs.values()) log.compared = false;
		void this.#loadFiles(command, []);
		this.#forget(command);
		this.#schedule();
	}

	#call(command: Command, call: ExecCall): void {
		if (call.kind !== "resume") {
			this.#send(this.#newRun(command, call));
			return;
		}
		// `codex exec a && codex exec resume --last b`: one agent, whose log simply goes on.
		// Which of several it is, the log that goes on will tell.
		const own = command.runs.filter((run) => (call.resumeId ? [run.log?.id, run.call.resumeId?.toLowerCase()].includes(call.resumeId.toLowerCase()) : run.call.cwd === call.cwd));
		if (own.length > 0) {
			for (const run of own) {
				run.resumes = command.open ? Infinity : run.resumes + 1;
				run.nexts.push(askOf(command, call));
			}
			return;
		}
		const known = this.#known(command, call);
		if (known?.command === command) {
			known.resumes += 1;
			known.nexts.push(askOf(command, call));
		} else if (known && known.parent === command.parent && this.#isOver(known)) {
			const { command: old, state, startedAt, durationMs, background, model, effort } = known;
			this.#wake(known, command, call);
			if (!call.resumeId) void this.#recheck(known, command, call, { command: old, state, startedAt, durationMs, background, model, effort }).catch(() => undefined);
		} else {
			const run = this.#newRun(command, call);
			this.#send(run);
			void this.#findSession(run, command, call).catch(() => undefined);
		}
	}

	/** The run ended, as far as its log says by now. */
	#isOver(run: Run): boolean {
		const { log } = run;
		if (run.state === "running" && log) {
			try {
				log.tail.readSync((line) => this.#take(log, line), MAX_SYNC);
			} catch {
				// What was read until now decides.
			}
		}
		return run.state !== "running";
	}

	#newRun(command: Command, call: ExecCall): Run {
		const { chat } = command;
		const base = command.title || firstLine(call.prompt ?? "");
		command.count += 1;
		const run: Run = {
			id: `codex-${randomUUID()}`,
			chat,
			parent: command.parent,
			command,
			call,
			title: (base || "Codex run") + (command.count > 1 ? ` (${command.count})` : ""),
			named: base !== "",
			model: copied(call.model),
			effort: "",
			state: "running",
			startedAt: command.startedAt,
			durationMs: null,
			background: this.#inBackground(command),
			log: null,
			guess: null,
			over: false,
			overAt: 0,
			patience: AFTERLIFE_MS,
			resumes: 0,
			nexts: [],
			gate: null,
			begun: false,
			again: false,
			polls: 0,
			tools: new Set(),
			sent: "",
		};
		command.runs.push(run);
		chat.runs.push(run);
		this.#runs.add(run);
		let spare = chat.runs.filter((each) => each.over && each.state !== "running").length - MAX_FINISHED;
		if (spare > 0) {
			chat.runs = chat.runs.filter((each) => {
				if (spare <= 0 || !each.over || each.state === "running") return true;
				spare -= 1;
				this.#letGo(each);
				return false;
			});
		}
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

	/** `--last` means the session of the folder that was written to last. When that is another's, the run woken for it goes back to what it was. */
	async #recheck(run: Run, command: Command, call: ExecCall, before: Partial<Run>): Promise<void> {
		const gate = gateOf(command, call);
		const found = await this.#sessionOf(call, folderKey(folderOf(command, call)));
		if (!found || found.made.id === run.log?.id || run.command !== command || !run.gate || run.chat.disposed) return;
		Object.assign(run, before, { gate: null, guess: null, over: true, overAt: this.#now(), resumes: 0 });
		command.runs = command.runs.filter((each) => each !== run);
		this.#send(run);
		this.#letGo(run);
		const other = this.#newRun(command, call);
		if (command.over) Object.assign(other, { over: true, overAt: this.#now(), background: command.leaves !== "no" });
		this.#send(other);
		this.#follow(other, command, call, gate, found);
		this.#schedule();
	}

	#wake(run: Run, command: Command, call: ExecCall): void {
		this.#closeTools(run);
		Object.assign(run, { command, call, state: "running", startedAt: command.startedAt, durationMs: null, effort: "", background: this.#inBackground(command), guess: null, over: false, resumes: 0, nexts: [], gate: gateOf(command, call), begun: false, again: false, polls: 0 });
		if (call.model) run.model = copied(call.model);
		command.runs.push(run);
		this.#runs.add(run);
		const log = run.log;
		if (log) {
			Object.assign(log, { reader: null, lost: false });
			try {
				log.tail.skipToEnd();
			} catch {
				// The file is gone: a run with a timer and no steps.
			}
		}
		this.#send(run);
	}

	/** A session is one run's at a time: the last to resume it. */
	#own(run: Run, log: Log): void {
		// One that still waits for its own turn there gets that.
		for (const chat of this.#chats) for (const other of chat.runs) if (other !== run && !other.gate && other.log?.id === log.id) other.log.lost = true;
		log.lost = false;
		log.run = run;
		run.log = log;
	}

	/** The log of a session this chat did not start. */
	async #findSession(run: Run, command: Command, call: ExecCall): Promise<void> {
		// Its command may be over, and its texts dropped, before the session is found.
		const gate = gateOf(command, call);
		const found = await this.#sessionOf(call, folderKey(folderOf(command, call)));
		if (!found || run.log || !this.#runs.has(run) || run.command !== command || run.chat.disposed) return;
		this.#follow(run, command, call, gate, found);
	}

	#follow(run: Run, command: Command, call: ExecCall, gate: Gate, { path, made }: Session): void {
		const log = newLog(path, made);
		log.tail.skipToEnd(RESUME_BACK);
		log.cwd = folderOf(command, call);
		run.gate = gate;
		log.run = run;
		run.log = log;
	}

	async #sessionOf(call: ExecCall, folder: string): Promise<Session | null> {
		if (!call.resumeId && !call.resumeLast) return null;
		const sessions: Session[] = [];
		for await (const path of codexRollouts(this.#root)) {
			const made = createdAt(basename(path));
			if (!made) continue;
			if (!call.resumeId) sessions.push({ path, made });
			else if (made.id === call.resumeId.toLowerCase()) return { path, made };
		}
		// An old session can be the last one that was written to.
		const written: { readonly path: string; readonly made: Session["made"]; readonly at: number }[] = [];
		for (let i = 0; i < sessions.length; i += 64) {
			written.push(...(await Promise.all(sessions.slice(i, i + 64).map(async (each) => ({ ...each, at: (await stat(each.path).catch(() => null))?.mtimeMs ?? 0 })))));
		}
		for (const each of written.sort((a, b) => b.at - a.at).slice(0, MAX_LAST_LOOKUP)) {
			const head = newLog(each.path, each.made);
			await head.tail.read((line) => this.#take(head, line), () => head.exec === null).catch(() => undefined);
			if (head.cwd && folderKey(head.cwd) === folder) return each;
		}
		return null;
	}

	#inBackground(command: Command): boolean {
		if (command.background || command.outlived) return true;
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
			this.#finish([command], result);
			return;
		}
		const under = (id: string | null, depth = 0): boolean => id !== null && depth < 20 && (id === toolUseId || under(chat.tasks.get(id)?.parent ?? null, depth + 1));
		// A subagent's commands in the background tell their own end, and so do its subagents there, with what they run.
		const endsWith = (id: string | null, depth = 0): boolean => {
			if (id === null || depth >= 20) return false;
			const task = chat.tasks.get(id);
			return id === toolUseId || (!task?.background && endsWith(task?.parent ?? null, depth + 1));
		};
		this.#finish([...chat.commands.values()].filter((each) => !each.background && endsWith(each.parent)), result);
		chat.surviving = chat.runs.filter((run) => run.state === "running" && under(run.parent));
		for (const run of chat.surviving) run.again = true;
		// What is above them must stay known while they work.
		if (chat.surviving.length === 0) chat.tasks.delete(toolUseId);
	}

	/** Stop, or the turn failed: its own runs are over, those in the background may work on, unless the agent itself is `gone`. */
	#stopped(chat: Chat, gone: boolean): void {
		this.#finish([...chat.commands.values()].filter((command) => gone || !this.#inBackground(command)), "cancelled");
		const now = this.#now();
		for (const run of chat.runs) {
			if (run.state === "running") run.again = true;
			// Stop ends the command with an error first, which looked like a failure.
			else if (run.state === "failed" && run.guess && !run.background && run.command.turn === chat.turn && now - run.guess.at < STOP_MS) {
				run.state = "cancelled";
				this.#send(run);
			}
		}
	}

	#finish(commands: readonly Command[], result: TaskEnd): void {
		const runs = commands.flatMap((command) => command.runs.filter((run) => run.command === command));
		const owned = runs.flatMap((run) => (run.log && isRead(run) ? [run.log] : []));
		for (const log of owned) {
			try {
				log.tail.readSync((line) => this.#take(log, line), Math.floor(MAX_SYNC / owned.length));
			} catch {
				// What was read until now decides.
			}
		}
		const now = this.#now();
		for (const run of runs) {
			const leaves = result === "done" ? run.command.leaves : "no";
			Object.assign(run, { over: true, overAt: now, polls: 0, patience: AFTERLIFE_MS });
			if (run.state === "running") {
				if (leaves === "no") this.#guess(run, result === "done" && isFollowed(run) ? "failed" : result, result === "done" ? now : now + LAST_BREATH_MS);
				else {
					run.background = true;
					run.patience = leaves === "maybe" ? GRACE_MS : isFollowed(run) ? SILENT_MS : AFTERLIFE_MS;
					this.#send(run);
				}
			}
			if (!run.guess && run.state !== "running") this.#letGo(run);
		}
		for (const command of commands) {
			command.over = true;
			command.chat.commands.delete(command.toolUseId);
			// A loop that sent its agents to the background is over before their logs are there.
			if (command.open && result === "done" && command.leaves !== "no") this.#lingering.set(command, 0);
			this.#forget(command);
		}
	}

	/** Nothing told the run's own end: say what its command's end, or its silence, makes of it. */
	#guess(run: Run, state: TaskEnd, from: number): void {
		run.guess = { at: this.#now(), from };
		run.state = state;
		this.#closeTools(run);
		this.#send(run);
	}

	/** Stop following a run. Kept is what a resume needs: whose log it is, and how far it was read. */
	#letGo(run: Run): void {
		this.#runs.delete(run);
		run.call = NO_CALL;
		run.nexts = [];
		run.tools.clear();
		const log = run.log;
		if (log) {
			Object.assign(log, { reader: null, prompt: null, kept: [] });
			log.tail.rest();
		}
		this.#forget(run.command);
	}

	/** Drop the texts of a command whose logs are all found, or no longer looked for. */
	#forget(command: Command): void {
		if ((command.open && !command.over) || this.#lingering.has(command) || command.runs.some((run) => run.command === command && this.#runs.has(run) && isLooking(run))) return;
		for (const run of command.runs) if (run.command === command) run.call = { ...NO_CALL, kind: run.call.kind };
		Object.assign(command, { calls: [], source: "", hints: [] });
		command.inline.clear();
		command.parts.clear();
		command.files.clear();
	}

	#idle(): boolean {
		if (this.#runs.size > 0 || this.#lingering.size > 0) return false;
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

		await Promise.all(
			[...this.#runs].map(async (run) => {
				const log = run.log;
				if (log) await log.tail.read((line) => this.#take(log, line), () => isRead(run) && this.#runs.has(run)).catch(() => undefined);
			}),
		);

		// Counted in polls, not by the clock: a PC that slept did not wait.
		for (const [command, polls] of [...this.#lingering]) {
			this.#lingering.set(command, polls + 1);
			if (polls * this.#pollMs <= SOON_MS) continue;
			this.#lingering.delete(command);
			this.#forget(command);
		}
		for (const run of this.#runs) {
			if (!run.over) continue;
			run.polls += 1;
			// Its log was found after all, and has no end.
			if (run.guess && run.state === "done" && isFollowed(run)) {
				run.state = "failed";
				this.#closeTools(run);
				this.#send(run);
			}
			if (run.state !== "running" && !run.guess) this.#letGo(run);
			else if (run.polls * this.#pollMs > run.patience) {
				if (run.state === "running") {
					const gaveUp = run.patience === SILENT_MS;
					this.#guess(run, isFollowed(run) ? "failed" : "done", run.overAt);
					Object.assign(run, { polls: 0, patience: run.log ? SILENT_MS : AFTERLIFE_MS });
					if (gaveUp) this.#letGo(run);
				} else this.#letGo(run);
			}
		}
		if (this.#seekers().length === 0) this.#logs.clear();
	}

	/** Look for the logs of the runs that lack one. */
	async #look(): Promise<void> {
		// From before the folders are listed: a log made after that is not in the list.
		const asOf = this.#now();
		for (const dir of this.#days()) this.#consider(dir, await readdir(dir).catch(() => []));
		await Promise.all(
			[...this.#logs.values()].map(async (log) => {
				log.polls += 1;
				// Once it shows whose it is, the rest can wait for the run that takes it.
				await log.tail.read((line) => this.#take(log, line), () => log.run === null && log.exec !== false && !log.prompt && !log.begun).catch(() => undefined);
			}),
		);
		const fresh = [...this.#logs.values()].filter((log) => log.prompt && !log.compared);
		if (fresh.length > 0) {
			for (const log of fresh) log.compared = true;
			await Promise.all(this.#seekers().map((command) => this.#loadFiles(command, fresh)));
		}
		this.#match(asOf);
	}

	/** The commands that may still open a log. */
	#seekers(): Command[] {
		const commands = new Set([...this.#runs].filter(isLooking).map((run) => run.command));
		for (const chat of this.#chats) for (const command of chat.commands.values()) if (command.open) commands.add(command);
		for (const command of this.#lingering.keys()) commands.add(command);
		return [...commands];
	}

	/** The day folders (local time) a log looked for can be in. */
	#days(): string[] {
		const now = this.#now();
		const since = Math.min(now, ...this.#seekers().map((command) => command.startedAt)) - SLACK_MS;
		return [...new Set([since, now - 86_400_000, now].filter((at) => at >= since).map((at) => dayFolder(this.#root, at)))];
	}

	/** Keep the logs young enough to be some seeker's, by name alone: a day can hold hundreds. */
	#consider(dir: string, names: readonly string[]): void {
		const since = Math.min(...this.#seekers().map((command) => command.startedAt)) - SLACK_MS;
		for (const [path, log] of this.#logs) if (log.created < since) this.#logs.delete(path);
		for (const [path, created] of this.#claimed) if (created < since) this.#claimed.delete(path);
		for (const name of names) {
			const made = createdAt(name);
			const path = join(dir, name);
			if (made && made.at >= since && !this.#claimed.has(path) && !this.#logs.has(path)) this.#logs.set(path, newLog(path, made));
		}
	}


	/**
	 * What a file the command names held. `paths` is where the command should
	 * find it. An earlier command may have moved the shell: with no such file
	 * there, the one in the log's folder will do, where that can be the shell's.
	 */
	#texts(command: Command, name: string, paths: readonly string[], log: Log): readonly Prompt[] {
		const own = paths.flatMap((path) => command.files.get(path) ?? []);
		if (own.length > 0 || command.settledIn || !this.#isNear(command, command.folder, log)) return own;
		return command.files.get(resolve(log.cwd, nativePath(name))) ?? [];
	}

	/** The log's folder is the one expected, or one the shell may have moved to: in the chat's own, or anywhere if the command says so, but not in another chat's. */
	#isNear(command: Command, expected: string, log: Log): boolean {
		const theirs = folderKey(log.cwd);
		if (!log.cwd || theirs === folderKey(expected)) return log.cwd !== "";
		const mine = folderKey(command.chat.cwd);
		const inMine = isWithin(theirs, mine);
		if (command.settledIn || (!inMine && !command.roams)) return false;
		return ![...this.#chats].some((chat) => {
			const other = folderKey(chat.cwd);
			return other !== mine && isWithin(theirs, other) && (!inMine || isWithin(other, mine));
		});
	}

	async #loadFiles(command: Command, logs: readonly Log[]): Promise<void> {
		const named = namedFiles(command);
		await this.#readFiles(command, named.flatMap(({ paths }) => paths));
		if (command.settledIn) return;
		const lost = named.filter(({ paths }) => !paths.some((path) => command.files.has(path)));
		await this.#readFiles(command, logs.filter((log) => this.#isNear(command, command.folder, log)).flatMap((log) => lost.map(({ name }) => resolve(log.cwd, nativePath(name)))));
	}

	async #readFiles(command: Command, paths: readonly string[]): Promise<void> {
		await Promise.all(
			[...new Set(paths)].filter((path) => mayLook(command, path)).map(async (path) => {
				try {
					const found = await stat(path);
					if (!found.isFile() || found.size > MAX_PROMPT_FILE) return;
					const prompt = promptOf((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
					const kept = command.files.get(path) ?? [];
					// The command may write the file itself: what it held before counts too.
					if (command.calls.length === 0 || !prompt.exact || kept.some((each) => each.exact === prompt.exact)) return;
					command.files.set(path, [...kept.slice(0, 1), ...kept.slice(1).slice(2 - MAX_VERSIONS), prompt]);
				} catch {
					// Not there, or not yet: the command may write it first.
				}
			}),
		);
	}

	/** Could the log be this call's at all: its time, model and folder do not say otherwise. */
	#possible(command: Command, call: ExecCall, log: Log): boolean {
		if (log.exec !== true || log.disputed || log.created < command.startedAt - SLACK_MS || log.review !== (call.kind === "review")) return false;
		if (call.model && log.model && call.model.toLowerCase() !== log.model.toLowerCase()) return false;
		const certain = call.cwd && isPlace(nativePath(call.cwd)) ? true : command.settledIn;
		return !certain || !log.cwd || folderKey(folderOf(command, call)) === folderKey(log.cwd);
	}

	#prove(command: Command, call: ExecCall, log: Log): Proof | null {
		const { prompt } = log;
		// The very same words from a folder it cannot be in are another's.
		if (!prompt || !this.#possible(command, call, log) || !this.#isNear(command, folderOf(command, call), log)) return null;
		const files = call.promptFile ? this.#texts(command, call.promptFile, [fileOf(command, call, call.promptFile)], log) : [];
		const hints = command.hints.map((name) => this.#texts(command, name, hintFiles(command, name), log));

		const inline = command.inline.get(call);
		const parts = command.parts.get(call);
		const words = inline ?? parts;
		const match = words ? matchOf(words, files, command.pipes, prompt) : null;
		if (words && !match) return null;
		if (inline && match) {
			const { level, piped, file } = match;
			if (!piped) return { level, whole: !call.promptFile && hints.length === 0, first: true };
			return { level, whole: file >= 0 || hints.some((texts) => texts.some((each) => likeness(each, piped) > 0)), first: file <= 0 };
		}
		if (match && match.file >= 0) return { level: 1, whole: false, first: match.file === 0 };
		if (!words && files.length > 0 && call.kind !== "review") {
			const found = files.findIndex((file) => likeness(file, prompt) > 0);
			return found < 0 ? null : { level: likeness(files[found]!, prompt), whole: true, first: found === 0 };
		}

		const long = lettersIn(prompt.plain) >= MIN_LETTERS;
		const holds = (file: Prompt): boolean => likeness(file, prompt) > 0 || (long && lettersIn(file.plain) >= MIN_LETTERS && prompt.plain.includes(file.plain));
		const hint = hints.findIndex((texts) => texts.some(holds));
		if (hint >= 0) {
			// As many files as calls without a prompt: each call has its own.
			const unknown = command.calls.filter((each) => !command.inline.has(each) && !each.promptFile);
			if (unknown.length === hints.length && unknown[hint] !== call) return null;
			return { level: 1, whole: true, first: hints[hint]!.findIndex(holds) === 0 };
		}
		if (long && command.source.includes(prompt.plain)) return { level: 1, whole: false, first: true };
		return parts && lettersIn(parts.join(" ")) >= MIN_LETTERS ? { level: 1, whole: false, first: true, partial: true } : null;
	}

	/** The call's prompt cannot be known, and nothing else speaks against the log. */
	#plausible(command: Command, call: ExecCall, log: Log): boolean {
		if (!this.#possible(command, call, log) || this.#expects(command, call) || folderKey(folderOf(command, call)) !== folderKey(log.cwd)) return false;
		const parts = command.parts.get(call);
		return !log.prompt || !parts || matchOf(parts, [], command.pipes, log.prompt) !== null;
	}

	/** Its log would have to prove itself. */
	#expects(command: Command, call: ExecCall): boolean {
		if (command.inline.has(call) || lettersIn((command.parts.get(call) ?? []).join(" ")) >= MIN_LETTERS) return true;
		return [...(call.promptFile ? [fileOf(command, call, call.promptFile)] : []), ...command.hints.flatMap((name) => hintFiles(command, name))].some((path) => command.files.has(path));
	}

	/** Give each log to the run that opened it, where that is sure. `asOf`: when the logs were listed. */
	#match(asOf: number): void {
		const settled = (log: Log): boolean => log.prompt !== null || log.begun || log.polls * this.#pollMs > NO_PROMPT_MS;
		const free = (): Log[] => [...this.#logs.values()].filter((log) => log.exec === true).sort((a, b) => a.created - b.created);
		const waiting = [...this.#runs].filter(isLooking);
		// A command that is over, and left nothing working, opened its logs before that.
		const inTime = (run: Run, log: Log): boolean => run.log === null && (!run.over || run.state === "running" || log.created <= run.overAt);
		const seekers = this.#seekers();
		/** Half a proof is none where another chat's command, whose prompt is not known, may have asked the same. */
		const holds = (command: Command, proof: Proof | null, log: Log): proof is Proof => {
			if (!proof?.partial) return proof !== null;
			if (!seekers.some((other) => other.chat !== command.chat && other.calls.some((call) => call.kind !== "resume" && this.#plausible(other, call, log)))) return true;
			log.contested = true;
			return false;
		};

		for (const level of [3, 2, 1]) {
			for (const log of free()) {
				const fits = waiting.flatMap((run) => {
					const proof = inTime(run, log) ? this.#prove(run.command, run.call, log) : null;
					return proof?.level === level && holds(run.command, proof, log) ? [{ run, proof, rank: rankOf(run, proof, log) }] : [];
				});
				const top = Math.max(...fits.map((fit) => fit.rank));
				const best = fits.filter((fit) => fit.rank === top);
				const [one] = best;
				if (!one) continue;
				// That one chat's command names the model proves nothing: the other's may run on it too.
				if (fits.some((fit) => fit.run.chat !== one.run.chat && Math.floor(fit.rank / 10) === Math.floor(top / 10))) {
					log.disputed = true;
					continue;
				}
				if (best.length > 1) {
					// The same prompt twice: the logs go in their order, so an earlier one must be known first.
					if (!best.every((fit) => isTwin(one, fit)) || free().some((other) => other.created < log.created && !settled(other))) continue;
				}
				this.#claim(one.run, log);
			}
		}

		// Without proof only a log no other command could have opened, alone in its folder and time.
		for (const log of free()) {
			if (seekers.filter((command) => command.calls.some((call) => call.kind !== "resume" && this.#plausible(command, call, log))).length > 1) log.contested = true;
		}
		for (const run of waiting) {
			const { command, call } = run;
			if (run.log || command.open || this.#expects(command, call)) continue;
			// Its own log may come second: wait until any that could be its is there.
			if (asOf <= command.startedAt + SOON_MS) continue;
			const near = [...this.#logs.values()].filter((log) => {
				if (log.exec === false || log.created < command.startedAt - SLACK_MS || log.created > command.startedAt + SOON_MS || !inTime(run, log)) return false;
				return log.exec === null ? log.polls * this.#pollMs <= NO_PROMPT_MS : this.#plausible(command, call, log);
			});
			const log = near[0];
			if (near.length !== 1 || !log || log.exec === null || log.contested || !settled(log)) continue;
			// It shows no prompt yet, and someone waits for one: it may be theirs.
			if (!log.prompt && waiting.some((other) => !other.log && this.#expects(other.command, other.call) && this.#possible(other.command, other.call, log))) continue;
			this.#claim(run, log);
		}

		for (const log of free()) {
			if (waiting.some((run) => inTime(run, log) && this.#prove(run.command, run.call, log))) continue;
			const offers = seekers
				.filter((command) => command.open && (!command.over || this.#lingering.has(command)))
				.flatMap((command) => {
					const call = command.calls.find((each) => each.kind !== "resume" && holds(command, this.#prove(command, each, log), log));
					return call ? [{ command, call }] : [];
				});
			const [offer] = offers;
			if (!offer || offers.length > 1) continue;
			const run = this.#newRun(offer.command, offer.call);
			run.startedAt = log.created;
			if (offer.command.over) Object.assign(run, { over: true, overAt: this.#now(), background: true });
			this.#claim(run, log);
		}
	}

	#claim(run: Run, log: Log): void {
		this.#logs.delete(log.tail.path);
		this.#claimed.set(log.tail.path, log.created);
		this.#own(run, log);
		if (log.model) run.model = log.model;
		if (log.effort) run.effort = log.effort;
		if (run.over && run.state === "running" && run.command.leaves === "yes") run.patience = SILENT_MS;
		const kept = log.kept;
		log.kept = [];
		if (!run.sent) this.#send(run);
		for (const item of kept) this.#apply(run, item);
		this.#forget(run.command);
	}

	#take(log: Log, line: string): void {
		if (log.lost) return;
		log.reader ??= new RolloutReader();
		for (const item of log.reader.push(line)) {
			if (item.type === "meta" && log.exec === null) {
				log.exec = item.exec;
				log.cwd = item.cwd;
				if (!item.exec && this.#logs.delete(log.tail.path)) this.#claimed.set(log.tail.path, log.created);
			} else if (item.type === "review") log.review = true;
			else if (item.type === "model") Object.assign(log, { model: item.model, effort: item.effort });
			else if (item.type === "prompt" && !log.run) log.prompt ??= promptOf(item.text);
			else if (item.type === "step" || item.type === "ended") log.begun = true;
			if (log.run) this.#apply(log.run, item);
			else log.kept.push(item);
		}
	}

	/** What a resumed session says, once its turn is the run's. */
	#pass(run: Run, gate: Gate, item: RolloutItem): void {
		if (item.type === "started") {
			const mine = item.at >= gate.since - SLACK_MS && (!run.over || run.state === "running" || item.at <= run.overAt);
			gate.turn = mine ? [item] : [];
			return;
		}
		const [began] = gate.turn;
		if (began?.type !== "started" || !run.log) return;
		gate.turn.push(item);
		let asked = 0;
		if (item.type === "prompt") {
			const answer = this.#answer(run, gate, began.at, promptOf(item.text));
			if (!answer) {
				gate.turn = [];
				return;
			}
			asked = answer.index;
			// Codex writes the prompt first. Where it is not known, any sign of the turn will do.
		} else if (item.type === "model" || gate.asks.some((ask) => ask.prompt || ask.parts || ask.file) || this.#rivals(run, began.at).length > 0) return;
		run.gate = null;
		if (run.state !== "running" && !run.guess) {
			// Asked once, and those before it had their chance.
			if (gate.asks === run.nexts && run.resumes !== Infinity) {
				run.nexts.splice(0, asked + 1);
				run.resumes = run.nexts.length;
			}
			run.state = "running";
		}
		run.begun = false;
		if (run.over && run.command.leaves === "yes") run.patience = SILENT_MS;
		this.#own(run, run.log);
		for (const each of gate.turn) this.#apply(run, each);
	}

	/** The other runs that wait for a turn of their own in this one's session, and may have begun this one. */
	#rivals(run: Run, began: number): Run[] {
		return [...this.#runs].filter((other) => other !== run && other.gate && other.log?.id === run.log?.id && began >= other.gate.since - SLACK_MS);
	}

	/** Which of a run's resumes began this turn, when it is not as much another's. */
	#answer(run: Run, gate: Gate, began: number, prompt: Prompt): Answer | null {
		const answer = askedIn(gate, prompt);
		const turn = `${run.log?.id} ${began}`;
		const owner = this.#turns.get(turn);
		if (!answer || (owner !== undefined && owner !== run)) return null;
		for (const other of this.#rivals(run, began)) {
			const theirs = other.gate && askedIn(other.gate, prompt);
			if (!theirs || (answer.sure && !theirs.sure)) continue;
			if (answer.sure === theirs.sure && other.chat !== run.chat) this.#keepTurn(turn, null);
			// In one chat the turns go in the order of their commands.
			else if (answer.sure === theirs.sure && other.startedAt > run.startedAt) continue;
			return null;
		}
		this.#keepTurn(turn, run);
		return answer;
	}

	#keepTurn(turn: string, owner: Run | null): void {
		this.#turns.set(turn, owner);
		if (this.#turns.size > MAX_TURNS) this.#turns.delete(this.#turns.keys().next().value!);
	}

	#apply(run: Run, item: RolloutItem): void {
		if (run.chat.disposed || run.log?.lost || item.type === "meta" || item.type === "review") return;
		if (run.gate) {
			this.#pass(run, run.gate, item);
			return;
		}
		const works = run.state === "running" || run.guess !== null;
		if (item.type === "started" && works && run.begun && run.log) {
			// One command runs one turn at a time: someone else goes on with the session.
			run.log.lost = true;
			return;
		}
		if (item.type === "started" && !works) {
			// Its own command may resume it. Any other way it is not this run's doing.
			if (run.resumes === 0 || (run.over && item.at > run.overAt)) return;
			run.gate = { asks: run.nexts, pipes: run.command.pipes, since: item.at, turn: [item] };
			return;
		}
		run.polls = 0;
		if (item.type === "model") {
			if (!works) return;
			Object.assign(run, { model: item.model, effort: item.effort });
		} else if (item.type === "prompt") {
			const name = run.named ? "" : firstLine(item.text);
			if (name) run.title = name;
			run.named = true;
		} else if (item.type === "ended") {
			if (run.state !== "running" && !run.guess) return;
			run.state = item.state;
			run.durationMs = item.durationMs;
			run.guess = null;
			run.begun = false;
			run.again = false;
			this.#closeTools(run);
		} else {
			if (run.guess) {
				if (item.at < run.guess.from) {
					// Read late: what it did is still worth knowing.
					if (item.type === "started") Object.assign(run, { startedAt: item.at, begun: true });
					this.#send(run);
					if (item.type === "step") this.#step(run, item.step, item.at);
					return;
				}
				// Its command is over and it still works.
				run.guess = null;
				run.state = "running";
				run.background = true;
			} else if (run.state !== "running") return;
			if (run.over && item.at > run.overAt) run.patience = SILENT_MS;
			if (item.type === "started") {
				run.startedAt = item.at;
				run.durationMs = null;
				run.begun = true;
			}
		}
		if (run.again && run.state === "running") {
			run.again = false;
			run.sent = "";
		}
		this.#send(run);
		if (item.type === "step") this.#step(run, item.step, item.at);
		// A loop goes on for as long as it likes: what is done with is let go of at once.
		if (item.type === "ended" && run.command.open && !run.command.over && run.resumes === 0) {
			Object.assign(run, { over: true, overAt: this.#now() });
			run.command.runs = run.command.runs.filter((each) => each !== run);
			this.#letGo(run);
		}
	}

	#step(run: Run, step: AgentRunStep, at: number): void {
		if (step.type === "tool-start") run.tools.add(step.id);
		if (step.type === "tool-end") run.tools.delete(step.id);
		this.#emit(run, { kind: "agent-run-step", sessionId: run.command.sessionId, runId: run.id, step, at });
	}

	/** A run that was cut off leaves the tool it was in open. */
	#closeTools(run: Run): void {
		for (const id of [...run.tools]) this.#step(run, { type: "tool-end", id, isError: true }, this.#now());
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
			...(run.effort ? { effort: run.effort } : {}),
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

const NO_CALL: ExecCall = { kind: "run", model: "", prompt: null, promptParts: null, promptFile: null, cwd: null, shellCwd: null, resumeId: null, resumeLast: false };

const isLooking = (run: Run): boolean => run.log === null && run.call.kind !== "resume";
const isFollowed = (run: Run): boolean => run.log !== null && !run.log.lost && !run.gate;
/** Its log may still tell something of it. */
const isRead = (run: Run): boolean => run.log !== null && !run.log.lost && (run.state === "running" || run.guess !== null || run.resumes > 0);
/** Whether a command can pipe text to Codex: not `codex exec … | tee`, nor `< /dev/null`. */
const PIPES = /(?<!\|)\|(?!\|)[\s\S]*\bcodex\b|<(?!\s*(?:\/dev\/null|nul)\b)/i;
/** Files on another computer only where the chat itself works there. */
const mayLook = (command: Command, path: string): boolean => !isRemote(path) || isWithin(folderKey(path), folderKey(command.chat.cwd));

function askOf(command: Command, call: ExecCall): Ask {
	const file = call.promptFile ? fileOf(command, call, call.promptFile) : null;
	return { prompt: call.prompt?.trim() ? promptOf(call.prompt) : null, parts: call.promptParts?.map(plainOf) ?? null, file: file && mayLook(command, file) ? file : null };
}
const gateOf = (command: Command, call: ExecCall): Gate => ({ asks: [askOf(command, call)], pipes: command.pipes, since: command.startedAt, turn: [] });

/** Read as the turn begins: the command may have written it just before. */
function promptIn(file: string): Prompt | null {
	try {
		const found = statSync(file);
		return found.isFile() && found.size <= MAX_PROMPT_FILE ? promptOf(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : null;
	} catch {
		return null;
	}
}

/** Which of the resumes asks what the turn asks. Not sure: nothing speaks against it, but part of what it asks is not known. */
type Answer = { readonly index: number; readonly sure: boolean };
function askedIn(gate: Gate, prompt: Prompt): Answer | null {
	const answers = gate.asks.flatMap((ask, index): Answer[] => {
		const file = ask.file ? promptIn(ask.file) : null;
		const words = ask.prompt ?? ask.parts;
		if (!words) return !file || likeness(file, prompt) ? [{ index, sure: file !== null }] : [];
		const match = matchOf(words, file?.exact ? [file] : [], gate.pipes, prompt);
		if (!match) return [];
		return [{ index, sure: ask.prompt !== null && (match.piped ? match.file >= 0 : !ask.file || file !== null) }];
	});
	return answers.find((answer) => answer.sure) ?? answers[0] ?? null;
}
/** A refused image ends no turn: one that runs carries on. */
const isStop = (event: UiEvent): boolean => event.kind === "turn-cancelled" || (event.kind === "run-error" && event.reason !== "bad-image");

function newLog(path: string, made: { readonly id: string; readonly at: number }): Log {
	return { id: made.id, created: made.at, tail: new Tail(path), reader: null, run: null, kept: [], exec: null, review: false, cwd: "", model: "", effort: "", prompt: null, begun: false, polls: 0, compared: false, contested: false, disputed: false, lost: false };
}

/** Where a call's Codex works. */
const folderOf = (command: Command, call: ExecCall): string => (call.cwd ? resolve(command.folder, nativePath(call.cwd)) : command.folder);
/** Where the shell that makes the call finds a file. */
const fileOf = (command: Command, call: ExecCall, name: string): string => resolve(command.folder, nativePath(call.shellCwd ?? ""), nativePath(name));
/** A file named anywhere in the command: before or after it moved. */
const hintFiles = (command: Command, name: string): string[] => [...new Set([resolve(command.folder, nativePath(name)), ...command.calls.map((call) => fileOf(command, call, name))])];
/** The files whose text may be a prompt of this command, and where it should find them. */
const namedFiles = (command: Command): { readonly name: string; readonly paths: string[] }[] => [
	...command.calls.flatMap((call) => (call.promptFile ? [{ name: call.promptFile, paths: [fileOf(command, call, call.promptFile)] }] : [])),
	...command.hints.map((name) => ({ name, paths: hintFiles(command, name) })),
];
/** Both as `folderKey` gives them. */
const isWithin = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** The folder of a day's sessions, by local time. */
function dayFolder(root: string, at: number): string {
	const day = new Date(at);
	return join(root, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
}


/** Among calls a log is proved for equally: the one whose file, folder and model fit best. */
function rankOf(run: Run, proof: Proof, log: Log): number {
	const own = folderKey(folderOf(run.command, run.call));
	const theirs = folderKey(log.cwd);
	// The shell may have moved before: then only the folder named in the command is seen in the log's.
	const under = run.call.cwd && !isPlace(nativePath(run.call.cwd)) ? folderKey(join(sep, run.call.cwd)).replace(/^[a-z]:/, "") : "";
	const folder = own === theirs ? 2 : under.length > 1 && theirs.endsWith(under) ? 1 : 0;
	return (proof.first ? 100 : 0) + folder * 10 + (run.call.model && log.model ? 1 : 0);
}

type Fit = { readonly run: Run; readonly proof: Proof };
/** Two calls nothing known tells apart, so that either log is as much the one's as the other's. */
function isTwin(a: Fit, b: Fit): boolean {
	if (a.run === b.run) return true;
	if (a.run.call.model !== b.run.call.model || folderKey(folderOf(a.run.command, a.run.call)) !== folderKey(folderOf(b.run.command, b.run.call))) return false;
	if (a.proof.whole && b.proof.whole) return true;
	const known = ({ run: { call } }: Fit): string => JSON.stringify([call.prompt, call.promptParts, call.promptFile]);
	return a.run.command === b.run.command && known(a) === known(b);
}

/** The command changes folder in a way the parser could not follow (`cd "$dir"`): a call without a folder may be anywhere. */
const movesUnread = (source: string, calls: readonly ExecCall[]): boolean => calls.some((call) => !call.cwd) && /(?:^|[\s;&|({"'])(?:cd|chdir|pushd|sl|set-location|push-location|-C|--cd)(?:[\s=]|$)/im.test(source);

/** Whether a command can end while its `codex exec` works on. */
function leavesRunning(source: string): Leaves {
	let leaves: Leaves = /\b(?:nohup|setsid|disown|start-process|start-job)\b|\bstart\s+(?:\/|"")/i.test(source) ? "maybe" : "no";
	for (const { index } of source.matchAll(/(?<![&>|<])&(?![&>])/g)) {
		let before = index - 1;
		while (before >= 0 && /[ \t]/.test(source[before]!)) before -= 1;
		// PowerShell's call operator: `& "C:\x\codex.exe" exec`.
		if (before < 0 || /[\n;|({=]/.test(source[before]!)) continue;
		leaves = "maybe";
		if (/^&[ \t]*(?:$|[\r\n)}]|(?:echo|printf|sleep|disown|codex|done)\b|\w+=["']?\$!)/.test(source.slice(index, index + 40)) && !/\bwait\b/i.test(source)) return "yes";
	}
	return leaves;
}

/** Text files a command names: `"$(cat task.md)"`, `Get-Content 'my task.txt' | codex exec -`. Not those it writes. */
function promptFiles(source: string): string[] {
	const head = source.slice(0, 20_000);
	const names = head.matchAll(/"([^"\n$]{1,260}\.(?:md|txt|prompt))"|'([^'\n]{1,260}\.(?:md|txt|prompt))'|([^\s"'`|<>()=;&$]{1,260}\.(?:md|txt|prompt))(?!\w)/gi);
	const written = /(?:>|\s-o|--output-last-message|\btee(?:-object)?|\bout-file)[\s=]*$/i;
	return [...new Set([...names].filter((match) => !written.test(head.slice(Math.max(0, match.index - 40), match.index))).map((match) => match[1] ?? match[2] ?? match[3] ?? ""))].slice(0, 8);
}
