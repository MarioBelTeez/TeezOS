import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UiEvent } from "../claude/events.ts";
import { ExecTracker } from "./exec-tracker.ts";

vi.mock("node:fs/promises", async (original) => {
	const real = await original<typeof import("node:fs/promises")>();
	return { ...real, stat: vi.fn(real.stat) };
});

type RunEvent = Extract<UiEvent, { kind: "agent-run" }>;
type StepEvent = Extract<UiEvent, { kind: "agent-run-step" }>;

const POLL = 10;
const WINDOWS = process.platform === "win32";
/** A folder as this system writes it. */
const folder = (path: string): string => (WINDOWS ? `C:${path.replaceAll("/", "\\")}` : path);
const CWD = folder("/work/work");
const ASTRA = "gpt-6.3-astra";
const KILLED_PROMPT = "Run exactly this PowerShell command and wait: Start-Sleep -Seconds 50";
const EDIT_PROMPT = "Create a.txt containing hello with your patch tool, then run in PowerShell: Get-Content a.txt; then answer ok";

let root = "";
let trackers: { dispose(): void }[] = [];
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "exec-tracker-"));
});
afterEach(() => {
	for (const chat of trackers) chat.dispose();
	trackers = [];
	vi.useRealTimers();
	rmSync(root, { recursive: true, force: true });
});

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** Long enough for several polls to have done whatever they would. */
const settle = (): Promise<void> => sleep(POLL * 12);
async function until(what: () => boolean): Promise<void> {
	for (let i = 0; i < 300; i++) {
		if (what()) return;
		await sleep(POLL);
	}
	throw new Error("It did not happen in time.");
}

const two = (n: number): string => String(n).padStart(2, "0");
let serial = 0;
/** A session id as Codex makes them: its first 48 bits are the time. */
function idAt(at: number): string {
	const hex = at.toString(16).padStart(12, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${String(++serial).padStart(12, "0")}`;
}

type LogOptions = { readonly at?: number; readonly cwd?: string; readonly prompt?: string; readonly model?: string; readonly exec?: boolean; readonly review?: boolean };

/** A real log, moved to another time and folder, written as far as a test wants. */
class Log {
	readonly id: string;
	readonly file: string;
	readonly lines: string[];
	constructor(name: "edit" | "failed" | "killed" | "resumed", options: LogOptions = {}) {
		const at = options.at ?? Date.now();
		this.id = idAt(at);
		const raw = readFileSync(new URL(`./__fixtures__/exec-${name}.jsonl`, import.meta.url), "utf8").trimEnd().split("\n");
		const entries = raw.map((line) => JSON.parse(line));
		if (options.review) {
			const item = { type: "EnteredReviewMode", id: "r", target: { type: "uncommittedChanges" }, user_facing_hint: "current changes" };
			entries.splice(1, 0, { timestamp: entries[0].timestamp, type: "event_msg", payload: { type: "item_completed", item } });
		}
		const first = Date.parse(entries[0].payload.timestamp);
		const oldId = entries[0].payload.id;
		this.lines = entries.map((entry) => {
			entry.timestamp = new Date(Date.parse(entry.timestamp) - first + at).toISOString();
			if (entry.type === "session_meta") {
				entry.payload.timestamp = new Date(at).toISOString();
				entry.payload.cwd = options.cwd ?? CWD;
				if (options.exec === false) Object.assign(entry.payload, { source: "vscode", originator: "another_app" });
			}
			if (entry.type === "turn_context" && options.model) entry.payload.model = options.model;
			if (entry.payload.item?.type === "UserMessage" && options.prompt) entry.payload.item.content[0].text = options.prompt;
			return `${JSON.stringify(entry).replaceAll(oldId, this.id)}\n`;
		});
		const day = new Date(at);
		const date = [String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate())];
		const dir = join(root, ...date);
		mkdirSync(dir, { recursive: true });
		this.file = join(dir, `rollout-${date.join("-")}T${two(day.getHours())}-${two(day.getMinutes())}-${two(day.getSeconds())}-${this.id}.jsonl`);
	}
	/** What is not written yet happens this much later. */
	later(ms: number): this {
		for (const [i, line] of this.lines.entries()) {
			const entry = JSON.parse(line);
			this.lines[i] = `${JSON.stringify({ ...entry, timestamp: new Date(Date.parse(entry.timestamp) + ms).toISOString() })}\n`;
		}
		return this;
	}
	/** Write the next `count` lines (all that are left by default). */
	write(count = this.lines.length): this {
		appendFileSync(this.file, this.lines.splice(0, count).join(""));
		return this;
	}
}

function openChat(tracker: ExecTracker, cwd = CWD) {
	const events: UiEvent[] = [];
	const chat = tracker.chat({ cwd, onEvent: (event) => events.push(event) });
	trackers.push(chat);
	return {
		events,
		push: (event: UiEvent) => chat.push(event),
		dispose: () => chat.dispose(),
		start: (toolUseId: string, command: string, extra: { description?: string; parent?: string; name?: string; cwd?: string } = {}) =>
			chat.push({
				kind: "tool-start",
				sessionId: "s",
				toolUseId,
				name: extra.name ?? "Bash",
				input: { command, ...(extra.description ? { description: extra.description } : {}), ...(extra.cwd ? { cwd: extra.cwd } : {}) },
				parentToolUseId: extra.parent ?? null,
			}),
		end: (toolUseId: string, options: { isError?: boolean; launched?: true } = {}) =>
			chat.push({ kind: "tool-end", sessionId: "s", toolUseId, isError: options.isError ?? false, content: "", parentToolUseId: null, ...(options.launched ? { launched: true as const } : {}) }),
		runs: (): RunEvent[] => events.filter((e): e is RunEvent => e.kind === "agent-run"),
		ids: (): string[] => [...new Set(events.flatMap((e) => (e.kind === "agent-run" ? [e.runId] : [])))],
		last: (runId?: string): RunEvent | undefined => events.filter((e): e is RunEvent => e.kind === "agent-run" && (!runId || e.runId === runId)).at(-1),
		steps: (runId?: string): StepEvent[] => events.filter((e): e is StepEvent => e.kind === "agent-run-step" && (!runId || e.runId === runId)),
		says: (runId?: string): string[] =>
			events.flatMap((e) => (e.kind === "agent-run-step" && (!runId || e.runId === runId) && e.step.type === "says" ? [e.step.text] : [])),
	};
}
const newTracker = (now?: () => number): ExecTracker => new ExecTracker({ sessionsRoot: root, pollMs: POLL, ...(now ? { now } : {}) });
const TURN_END: UiEvent = { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null };
const PLUM = 'codex exec "Remember the word plum. Then edit nothing and answer: ok"';
const STOPPED: UiEvent = { kind: "turn-cancelled", sessionId: "s", durationMs: 1 };

/** A tracker that polls every `pollMs` of a time that only `pass` moves on; its files are read for real. */
const slowTracker = (pollMs: number): ExecTracker => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	return new ExecTracker({ sessionsRoot: root, pollMs });
};
async function pass(ms: number, pollMs: number): Promise<void> {
	for (let gone = 0; gone < ms; gone += pollMs) {
		vi.advanceTimersByTime(pollMs);
		// The next poll is set once this one has read its files. With nothing left to follow there is none.
		for (const since = performance.now(); vi.getTimerCount() === 0 && performance.now() - since < 1000; ) await new Promise((done) => setImmediate(done));
		if (vi.getTimerCount() === 0) return;
	}
}
async function inFolder(work: (files: string) => Promise<void>): Promise<void> {
	const files = mkdtempSync(join(tmpdir(), "exec-prompts-"));
	try {
		await work(files);
	} finally {
		rmSync(files, { recursive: true, force: true });
	}
}

describe("ExecTracker: what the chat sees at once", () => {
	it("forwards every event unchanged, with the run right after its command", () => {
		const chat = openChat(newTracker());
		const start: UiEvent = { kind: "tool-start", sessionId: "s", toolUseId: "t1", name: "Bash", input: { command: `codex exec -m ${ASTRA} "say hi"`, description: "Ask Astra" }, parentToolUseId: "task" };
		const text: UiEvent = { kind: "text", sessionId: "s", text: "hello" };
		chat.push(start);
		chat.push(text);
		expect(chat.events[0]).toBe(start);
		expect(chat.events[1]).toMatchObject({ kind: "agent-run", sessionId: "s", agent: "codex", parentToolUseId: "task", title: "Ask Astra", model: ASTRA, state: "running", background: false });
		expect(chat.events[2]).toBe(text);
		expect(chat.events).toHaveLength(3);
	});

	it("adds nothing for other commands and other tools", () => {
		const chat = openChat(newTracker());
		chat.start("t1", "npm test");
		chat.start("t2", 'git commit -m "try codex exec"');
		chat.start("t3", 'codex exec "hi"', { name: "Write" });
		expect(chat.runs()).toHaveLength(0);
	});

	it("reads Antigravity's CommandLine", () => {
		const chat = openChat(newTracker());
		chat.push({ kind: "tool-start", sessionId: "s", toolUseId: "t1", name: "run_command", input: { CommandLine: 'codex exec "say hi"' }, parentToolUseId: null });
		expect(chat.last()).toMatchObject({ title: "say hi" });
	});

	it("looks into the shell a Codex chat names with each command", () => {
		const chat = openChat(newTracker());
		chat.start("t1", `"C:\\x\\pwsh.exe" -Command 'codex exec "say hi"'`);
		chat.start("t2", `/bin/bash -lc "codex exec \\"say ho\\""`);
		chat.start("t3", `"C:\\x\\pwsh.exe" -Command 'echo "codex exec hi"'`);
		expect(chat.runs().map((e) => e.title)).toEqual(["say hi", "say ho"]);
	});

	it("names a run by its prompt when the command has no description, and numbers several", () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${"x".repeat(90)}"`);
		expect(chat.last()?.title.length).toBeLessThanOrEqual(60);
		chat.start("t2", "codex exec one & codex exec two & wait", { description: "Two agents" });
		expect(chat.runs().slice(1).map((e) => e.title)).toEqual(["Two agents", "Two agents (2)"]);
		expect(new Set(chat.ids()).size).toBe(3);
	});
});

describe("ExecTracker: following a log", () => {
	it("tells the steps live, Codex's own start and its duration", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`, { description: "Edit" });
		const log = new Log("edit").write(4);
		const started = Date.parse(JSON.parse(readFileSync(log.file, "utf8").split("\n")[1]!).timestamp);
		await until(() => chat.last()?.model === ASTRA);
		expect(chat.last()).toMatchObject({ state: "running", startedAt: started });
		log.write(1);
		await until(() => chat.says().length === 1);
		expect(chat.last()?.state).toBe("running");
		log.write();
		await until(() => chat.last()?.state === "done");
		expect(chat.last()).toMatchObject({ durationMs: 19332, startedAt: started });
		expect(chat.steps().some((e) => e.step.type === "tool-start" && e.step.name === "Bash")).toBe(true);
		const before = chat.runs().length;
		chat.end("t1");
		expect(chat.runs()).toHaveLength(before);
	});

	it("holds back a half-written line and a character cut in two", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		const log = new Log("edit").write(4);
		const line = Buffer.from(log.lines.shift()!);
		// The fixture's first message starts with "I’ll": cut inside the quote mark.
		const cut = line.indexOf(Buffer.from("’")) + 1;
		appendFileSync(log.file, line.subarray(0, cut));
		await settle();
		expect(chat.says()).toHaveLength(0);
		appendFileSync(log.file, line.subarray(cut));
		await until(() => chat.says().length === 1);
		expect(chat.says()[0]).toContain("I’ll create");
	});

	it("reads lines longer than one read, and goes on after them", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		const log = new Log("edit").write(4);
		appendFileSync(log.file, `${JSON.stringify({ timestamp: new Date().toISOString(), type: "response_item", payload: { type: "junk", text: "é".repeat(200_000) } })}\n`.repeat(5));
		log.write();
		await until(() => chat.last()?.state === "done");
		expect(chat.says()).toHaveLength(2);
	});

	it("sends the end of a log it follows before the command's, though no poll saw it", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec -m gpt-no-such-model "say hi"');
		const log = new Log("failed").write(4);
		await until(() => chat.last()?.startedAt !== chat.runs()[0]?.startedAt);
		log.write();
		chat.end("t1", { isError: true });
		expect(chat.last()).toMatchObject({ state: "failed" });
		expect(chat.last()?.durationMs).toBeGreaterThan(0);
		expect(chat.events.at(-1)).toMatchObject({ kind: "tool-end", toolUseId: "t1" });
	});

	it("tells a run's own end a moment later when its log was not found in time", async () => {
		let ahead = 0;
		const chat = openChat(newTracker(() => Date.now() + ahead));
		chat.start("t1", 'codex exec "say hi"');
		new Log("failed").write();
		chat.end("t1");
		expect(chat.last()?.state).toBe("done");
		await until(() => chat.last()?.state === "failed");
		expect(chat.last()?.durationMs).toBeGreaterThan(0);
		chat.start("t2", `codex exec "${KILLED_PROMPT}"`);
		new Log("killed").write();
		ahead = 60_000;
		chat.end("t2");
		await until(() => chat.last(chat.ids()[1])?.state === "failed");
	});

	it("keeps reading a log whose prompt comes late", async () => {
		const chat = openChat(slowTracker(1000));
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		const log = new Log("edit").write(2);
		await pass(15_000, 1000);
		log.write(3);
		await pass(3000, 1000);
		expect(chat.says()).toHaveLength(1);
	});

	it("calls a killed run failed, and closes the tool it was in", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `timeout 60 codex exec "${KILLED_PROMPT}"`);
		new Log("killed").write();
		await until(() => chat.steps().some((e) => e.step.type === "tool-start"));
		chat.end("t1");
		expect(chat.last()).toMatchObject({ state: "failed" });
		expect(chat.last()).not.toHaveProperty("durationMs");
		const open = new Set<string>();
		for (const { step } of chat.steps()) {
			if (step.type === "tool-start") open.add(step.id);
			if (step.type === "tool-end") open.delete(step.id);
		}
		expect(open.size).toBe(0);
		await settle();
		expect(chat.last()).toMatchObject({ state: "failed" });
	});

	it("takes the command's own result when there is no log", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "one"');
		chat.start("t2", 'codex exec "two"');
		await settle();
		expect(chat.runs()).toHaveLength(2);
		chat.end("t1");
		chat.end("t2", { isError: true });
		expect(chat.ids().map((id) => chat.last(id)?.state)).toEqual(["done", "failed"]);
	});

	it("survives a log it cannot read", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "say hi"');
		const log = new Log("failed");
		writeFileSync(log.file, 'not json\n{"type":"session_meta"}\n{"type":"event_msg","payload":7}\n\u0000\n');
		await settle();
		expect(chat.runs()).toHaveLength(1);
		chat.end("t1");
		expect(chat.last()).toMatchObject({ state: "done" });
	});

	it("finds a log written after midnight for a command started before it", async () => {
		const midnight = new Date(2026, 5, 11).getTime();
		let now = midnight - 1000;
		const chat = openChat(newTracker(() => now));
		chat.start("t1", 'codex exec "say hi"');
		now = midnight + 1500;
		new Log("failed", { at: midnight + 1000 }).write();
		await until(() => chat.last()?.state === "failed");
	});

	it("finds a log in yesterday's folder once the day has changed", async () => {
		const midnight = new Date(2026, 5, 11).getTime();
		let now = midnight - 5000;
		const chat = openChat(newTracker(() => now));
		chat.start("t1", 'codex exec "say hi"');
		new Log("failed", { at: midnight - 3000 }).write();
		now = midnight + 8 * 3_600_000;
		await until(() => chat.last()?.state === "failed");
	});
});

describe("ExecTracker: whose log is whose", () => {
	it("tells two runs apart by their prompts, whichever log comes first", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec -m ${ASTRA} "Say the word plum"`, { description: "Plum" });
		chat.start("t2", `codex exec -m ${ASTRA} "Say the word pear"`, { description: "Pear" });
		const at = Date.now();
		const pear = new Log("resumed", { at, prompt: "Say the word pear" }).write(3);
		const plum = new Log("edit", { at: at + 1, prompt: "Say the word plum" }).write(3);
		await settle();
		// No prompt yet: nothing may be decided.
		expect(chat.runs()).toHaveLength(2);
		pear.write(3);
		plum.write();
		const [first, second] = chat.ids();
		await until(() => chat.last(first)?.state === "done" && chat.last(second)?.state === "done");
		expect(chat.last(first)).toMatchObject({ title: "Plum", durationMs: 19332 });
		expect(chat.last(second)).toMatchObject({ title: "Pear", durationMs: 7832 });
	});

	it("tells several in one command apart", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Say the word plum" & codex exec "Say the word pear" & wait');
		new Log("resumed", { prompt: "Say the word pear" }).write(6);
		const [first, second] = chat.ids();
		await until(() => chat.last(second)?.state === "done");
		expect(chat.last(first)?.state).toBe("running");
	});

	it("reads the prompt from a file, named by < or only mentioned in the command", async () => {
		const files = mkdtempSync(join(tmpdir(), "exec-prompts-"));
		try {
			writeFileSync(join(files, "plum.md"), "Say the word plum\r\nand stop.\r\n");
			writeFileSync(join(files, "pear.md"), "Say the word pear\r\nand stop.\r\n");
			const chat = openChat(newTracker(), files);
			chat.start("t1", "codex exec - < plum.md", { description: "Plum" });
			chat.start("t2", 'codex exec "$(cat pear.md)"', { description: "Pear" });
			const [first, second] = chat.ids();
			new Log("resumed", { cwd: files, prompt: "Say the word pear\nand stop." }).write(6);
			await until(() => chat.last(second)?.state === "done");
			expect(chat.last(first)?.state).toBe("running");
			new Log("edit", { cwd: files, prompt: "Say the word plum\nand stop." }).write();
			await until(() => chat.last(first)?.state === "done");
		} finally {
			rmSync(files, { recursive: true, force: true });
		}
	});

	it("does not guess between two commands whose prompts it cannot read, nor once one of them is over", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "$A"', { description: "A" });
		chat.start("t2", 'codex exec "$B"', { description: "B" });
		const log = new Log("resumed", { prompt: "second secret" }).write(1);
		await settle();
		chat.end("t2", { isError: true });
		await settle();
		log.write(5);
		await settle();
		expect(chat.runs()).toHaveLength(3);
		expect(chat.steps()).toHaveLength(0);
	});

	it("never takes a log on folder, model and time alone when more than one fits", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec -m ${ASTRA} "$TASK"`);
		new Log("edit", { prompt: "first secret" }).write();
		new Log("resumed", { prompt: "second secret" }).write(6);
		await settle();
		chat.end("t1");
		await settle();
		expect(chat.steps()).toHaveLength(0);
		expect(chat.last()).toMatchObject({ state: "done", title: "Codex run" });
	});

	it("takes no log from before the command, or long after it, without proof", async () => {
		const chat = openChat(newTracker());
		new Log("edit", { prompt: "older secret", at: Date.now() - 1000 }).write();
		chat.start("t1", 'codex exec "$TASK"');
		new Log("edit", { prompt: "later secret", at: Date.now() + 11_000 }).write();
		await settle();
		expect(chat.runs()).toHaveLength(1);
		expect(chat.steps()).toHaveLength(0);
	});

	it("waits for its own log to come too before it takes one without proof", async () => {
		let ahead = 0;
		const chat = openChat(newTracker(() => Date.now() + ahead));
		chat.start("t1", 'codex exec "$TASK"');
		new Log("edit", { prompt: "the terminal's secret" }).write();
		await settle();
		expect(chat.steps()).toHaveLength(0);
		new Log("resumed", { prompt: "mine" }).write();
		// At once: a look that listed the folder just before must not decide by the later clock.
		ahead = 11_000;
		await settle();
		expect(chat.steps()).toHaveLength(0);
		expect(chat.last()).toMatchObject({ title: "Codex run", state: "running" });
	});

	it("keeps the first log when another that fits comes later", async () => {
		let ahead = 0;
		const chat = openChat(newTracker(() => Date.now() + ahead));
		chat.start("t1", 'codex exec "$TASK"');
		const log = new Log("resumed", { prompt: "mine" }).write(4);
		ahead = 11_000;
		await until(() => chat.last()?.title === "mine");
		new Log("edit", { prompt: "somebody else's" }).write();
		log.write(2);
		await until(() => chat.last()?.state === "done");
		expect(chat.last()).toMatchObject({ title: "mine", durationMs: 7832 });
		expect(chat.ids()).toHaveLength(1);
	});

	it("tells one prompt in two worktrees apart by the folder each shell is in", async () => {
		const tracker = newTracker();
		const one = openChat(tracker);
		const other = openChat(tracker);
		one.start("t1", 'codex exec "check tests"', { cwd: folder("/work/a") });
		other.start("t1", 'codex exec "check tests"', { cwd: folder("/work/b") });
		new Log("resumed", { prompt: "check tests", cwd: folder("/work/b") }).write(6);
		await until(() => other.last()?.state === "done");
		new Log("edit", { prompt: "check tests", cwd: folder("/work/c") }).write();
		await settle();
		expect(one.last()?.state).toBe("running");
		expect(one.steps()).toHaveLength(0);
		new Log("edit", { prompt: "check tests", cwd: folder("/work/a") }).write();
		await until(() => one.last()?.state === "done");
	});

	it("prefers the chat in the log's folder when that is only a guess, and leaves a tie alone", async () => {
		const tracker = newTracker();
		const one = openChat(tracker, folder("/work/a"));
		const other = openChat(tracker, folder("/work/b"));
		one.start("t1", 'codex exec "check tests"');
		other.start("t1", 'codex exec "check tests"');
		new Log("edit", { prompt: "check tests", cwd: folder("/work/c") }).write();
		await settle();
		expect([...one.steps(), ...other.steps()]).toHaveLength(0);
		new Log("resumed", { prompt: "check tests", cwd: folder("/work/b") }).write(6);
		await until(() => other.last()?.durationMs === 7832);
	});

	it("compares the piped file too when the prompt itself is the same", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "a.md"), "about plums\n");
			writeFileSync(join(files, "b.md"), "about pears\n");
			const chat = openChat(newTracker(), files);
			chat.start("t1", 'codex exec "Review this" < a.md');
			chat.start("t2", 'codex exec "Review this" < b.md');
			chat.start("t3", 'cat a.md | codex exec "Judge this"');
			const [first, second, third] = chat.ids();
			new Log("resumed", { cwd: files, prompt: "Review this\n\n<stdin>\nabout pears\n</stdin>" }).write(6);
			await until(() => chat.last(second)?.state === "done");
			expect(chat.last(first)?.state).toBe("running");
			new Log("edit", { cwd: files, prompt: "Review this\n\n<stdin>\nabout plums\n</stdin>" }).write();
			new Log("edit", { cwd: files, prompt: "Judge this\n\n<stdin>\nabout plums\n</stdin>" }).write();
			await until(() => chat.last(first)?.state === "done" && chat.last(third)?.state === "done");
		}));

	it("leaves a tie between two commands alone when their prompts are only half known", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Follow the plan in $A"');
		chat.start("t2", 'codex exec "Follow the plan in $B"');
		new Log("edit", { prompt: "Follow the plan in one.md" }).write();
		await settle();
		expect(chat.steps()).toHaveLength(0);
	});

	it("gives the logs of one prompt asked twice out in their order", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Say the word plum" & codex exec "Say the word plum" & wait');
		const at = Date.now();
		const early = new Log("edit", { at, prompt: "Say the word plum" }).write(2);
		new Log("resumed", { at: at + 5, prompt: "Say the word plum" }).write(6);
		await settle();
		expect(chat.steps()).toHaveLength(0);
		early.write();
		const [first, second] = chat.ids();
		await until(() => chat.last(first)?.durationMs === 19332 && chat.last(second)?.durationMs === 7832);
	});

	it("follows a run whose prompt it cannot read when nothing else fits, and names it by that prompt", async () => {
		let ahead = 0;
		const chat = openChat(newTracker(() => Date.now() + ahead));
		chat.start("t1", 'codex exec "$A"');
		expect(chat.last()?.title).toBe("Codex run");
		new Log("edit", { prompt: "Fix the header\nand more" }).write();
		ahead = 11_000;
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.title).toBe("Fix the header");
	});

	it("keeps two chats apart, in one folder at one time", async () => {
		const tracker = newTracker();
		const one = openChat(tracker);
		const other = openChat(tracker);
		one.start("t1", 'codex exec "Say the word plum"');
		other.start("t1", 'codex exec "Say the word pear"');
		new Log("resumed", { prompt: "Say the word pear" }).write(6);
		new Log("edit", { prompt: "Say the word plum" }).write();
		await until(() => one.last()?.state === "done" && other.last()?.state === "done");
		expect(one.last()?.durationMs).toBe(19332);
		expect(other.last()?.durationMs).toBe(7832);
		expect(one.ids()[0]).not.toBe(other.ids()[0]);
	});

	it("never shows a run of the user's own terminal", async () => {
		const chat = openChat(newTracker());
		chat.start("t0", "npm test");
		new Log("edit", { prompt: "mine" }).write();
		chat.start("t1", `codex exec -m ${ASTRA} "Say the word plum"`);
		new Log("edit", { prompt: "typed in a terminal" }).write();
		new Log("edit", { prompt: "Say the word plum", cwd: folder("/elsewhere"), at: Date.now() - 60_000 }).write();
		new Log("edit", { prompt: "Say the word plum", model: "gpt-other" }).write();
		new Log("edit", { prompt: "Say the word plum", exec: false }).write();
		await settle();
		expect(chat.runs()).toHaveLength(1);
		expect(chat.steps()).toHaveLength(0);
		chat.end("t1");
		expect(chat.last()).not.toHaveProperty("durationMs");
	});

	it("rejects another folder when the command names its own", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec -C ${WINDOWS ? "/c/work/edit" : "/work/edit"} "Say the word plum"`);
		new Log("resumed", { prompt: "Say the word plum" }).write(6);
		await settle();
		expect(chat.last()?.state).toBe("running");
		new Log("edit", { prompt: "Say the word plum", cwd: WINDOWS ? "c:\\work\\edit\\" : "/work/edit/" }).write();
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.durationMs).toBe(19332);
	});

	it("adds an agent for each log a loop starts, told by the fixed words of its prompt", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'for f in a b; do codex exec "Fix the header of $f and stop"; done', { description: "Fix files" });
		new Log("resumed", { prompt: "Fix the header of a and stop" }).write(6);
		await until(() => chat.last()?.state === "done");
		new Log("edit", { prompt: "private: and stop, fix the header of" }).write();
		new Log("edit", { prompt: "Fix the header of b and stop" }).write();
		await until(() => chat.ids().length === 2 && chat.last()?.state === "done");
		expect(chat.last()).toMatchObject({ title: "Fix files (2)", durationMs: 19332 });
		await settle();
		expect(chat.ids()).toHaveLength(2);
	});

	it("takes nothing for a loop whose prompts it cannot know", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'for f in a b; do codex exec "$f"; done');
		new Log("edit", { prompt: "private" }).write();
		await settle();
		chat.end("t1");
		await settle();
		expect(chat.ids()).toHaveLength(1);
		expect(chat.steps()).toHaveLength(0);
		expect(chat.last()?.title).toBe("Codex run");
	});

	it("follows a proven log though the shell had moved in an earlier command", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Say the word plum"');
		chat.start("t2", 'codex exec -C sub "Say the word pear"');
		new Log("edit", { prompt: "Say the word plum", cwd: folder("/work/work/moved") }).write();
		new Log("resumed", { prompt: "Say the word pear", cwd: folder("/work/work/moved/sub") }).write(6);
		await until(() => chat.ids().every((id) => chat.last(id)?.state === "done"));
		expect(chat.ids().map((id) => chat.last(id)?.durationMs)).toEqual([19332, 7832]);
	});

	it("tells the same prompt in two folders under a moved shell apart", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec -C one "Say the word plum"');
		chat.start("t2", 'codex exec -C two "Say the word plum"');
		new Log("resumed", { prompt: "Say the word plum", cwd: folder("/work/work/moved/two") }).write(6);
		const [first, second] = chat.ids();
		await until(() => chat.last(second)?.state === "done");
		expect(chat.last(first)?.state).toBe("running");
	});

	it("tells two runs apart when the second got the first one's prompt file, rewritten", () =>
		inFolder(async (files) => {
			const chat = openChat(newTracker(), files);
			writeFileSync(join(files, "task.md"), "Say the word plum and stop.");
			chat.start("t1", "codex exec - < task.md");
			await settle();
			writeFileSync(join(files, "task.md"), "Say the word pear and stop.");
			chat.start("t2", "codex exec - < task.md");
			const [first, second] = chat.ids();
			new Log("resumed", { cwd: files, prompt: "Say the word pear and stop." }).write(6);
			await until(() => chat.last(second)?.state === "done");
			expect(chat.last(first)?.state).toBe("running");
		}));
});

describe("ExecTracker: resume", () => {
	it("wakes the same agent up and reads only what is new", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Remember the word plum. Then edit nothing and answer: ok"', { description: "Plum" });
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.effort).toBe("low");
		chat.end("t1");
		chat.start("t2", `codex exec resume ${log.id} "Which word? One word."`, { description: "Ask again" });
		expect(chat.ids()).toHaveLength(1);
		// Until its log says at which it works now.
		expect(chat.last()).not.toHaveProperty("effort");
		expect(chat.last()).toMatchObject({ state: "running", title: "Plum" });
		expect(chat.last()).not.toHaveProperty("durationMs");
		log.write();
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.durationMs).toBe(4800);
		expect(chat.says()).toEqual(["ok", "plum"]);
	});

	it("takes --last as the newest this chat ran, in the same command too", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Remember the word plum. Then edit nothing and answer: ok" && codex exec resume --last "Which word? One word."');
		expect(chat.ids()).toHaveLength(1);
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		log.write(3);
		await until(() => chat.last()?.state === "running");
		log.write();
		await until(() => chat.last()?.state === "done");
		chat.end("t1");
		chat.start("t2", 'codex exec resume --last "Again"');
		expect(chat.ids()).toHaveLength(1);
		expect(chat.last()?.state).toBe("running");
	});

	it("shows a session another chat resumed only there", async () => {
		const tracker = newTracker();
		const one = openChat(tracker);
		const other = openChat(tracker);
		one.start("t1", 'codex exec "Remember the word plum. Then edit nothing and answer: ok" && sleep 60');
		const log = new Log("resumed").write(6);
		await until(() => one.last()?.state === "done");
		const seen = one.events.length;
		other.start("t1", `codex exec resume ${log.id} "Which word? One word."`);
		expect(other.ids()[0]).not.toBe(one.ids()[0]);
		await settle();
		log.write();
		await until(() => other.last()?.state === "done");
		expect(other.says()).toEqual(["plum"]);
		one.end("t1");
		expect(one.events).toHaveLength(seen + 1);
	});

	it("does not start a run again for a resume that is not its command's", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Remember the word plum. Then edit nothing and answer: ok" && sleep 60');
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		log.write();
		await settle();
		expect(chat.says()).toEqual(["ok"]);
		expect(chat.last()).toMatchObject({ state: "done", durationMs: 7832 });
	});

	it("follows a session of an earlier day from its present end", async () => {
		const log = new Log("resumed", { at: Date.now() - 5 * 86_400_000 }).write(6);
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec resume ${log.id} "Which word? One word."`);
		await settle();
		expect(chat.steps()).toHaveLength(0);
		log.later(5 * 86_400_000).write();
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.durationMs).toBe(4800);
		expect(chat.says()).toEqual(["plum"]);
	});

	it("follows the folder's newest session for --last when this chat ran none", async () => {
		const log = new Log("resumed", { at: Date.now() - 3_600_000 }).write(6);
		new Log("edit", { at: Date.now() - 60_000, cwd: folder("/elsewhere") }).write();
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec resume --last "Which word? One word."');
		await settle();
		log.later(3_600_000).write();
		await until(() => chat.last()?.state === "done");
		expect(chat.says()).toEqual(["plum"]);
	});
});

/** What a review of the tracker found: sessions of others that were shown, and steps that were lost. */
describe("ExecTracker: only what the chat's own command did", () => {

	it("gives one prompt asked by two chats in one folder to neither, also once one of them is over", async () => {
		const tracker = newTracker();
		const one = openChat(tracker);
		const other = openChat(tracker);
		one.start("t1", `sleep 5; codex exec "${EDIT_PROMPT}"`);
		other.start("t1", `codex exec "${EDIT_PROMPT}"`);
		new Log("edit").write();
		await settle();
		other.end("t1");
		other.dispose();
		await settle();
		expect([one.steps(), other.steps()]).toEqual([[], []]);
	});

	it("takes no log with piped text for a command that pipes nothing", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Review this"');
		new Log("edit", { prompt: "Review this\n\n<stdin>\nsecret\n</stdin>" }).write();
		await settle();
		expect(chat.steps()).toEqual([]);
	});

	it("takes the file in the command's own folder for its prompt, not another folder's of that name", () =>
		inFolder(async (files) => {
			const [own, other] = [join(files, "own"), join(files, "other")];
			for (const dir of [own, other]) mkdirSync(dir);
			writeFileSync(join(own, "task.md"), "Do the thing this chat asked for");
			writeFileSync(join(other, "task.md"), EDIT_PROMPT);
			const chat = openChat(newTracker(), own);
			chat.start("t1", "codex exec - < task.md");
			await settle();
			new Log("edit", { cwd: other }).write();
			await settle();
			expect(chat.steps()).toEqual([]);
		}));

	// Only Windows signs in to another computer because a path names it.
	it.runIf(WINDOWS)("never touches a file on another computer that a command names", async () => {
		vi.mocked(stat).mockClear();
		const chat = openChat(newTracker());
		chat.start("t1", "codex exec - < //fileserver/share/task.md");
		chat.start("t2", "cat '\\\\fileserver\\share\\task.md' | codex exec -");
		new Log("edit").write();
		await settle();
		expect(vi.mocked(stat).mock.calls.filter(([path]) => /fileserver/.test(String(path)))).toEqual([]);
	});

	it("takes only a review's log for a review, and that for nothing else", async () => {
		let now = Date.now();
		const tracker = newTracker(() => now);
		const [review, theirs, unread] = [openChat(tracker, folder("/a")), openChat(tracker, folder("/b")), openChat(tracker, folder("/c"))];
		review.start("t1", "codex exec review --uncommitted");
		theirs.start("t1", "codex exec review --uncommitted");
		unread.start("t1", 'codex exec "$PROMPT"');
		new Log("edit", { at: now, cwd: folder("/a"), review: true }).write();
		new Log("edit", { at: now, cwd: folder("/b") }).write();
		new Log("edit", { at: now, cwd: folder("/c"), review: true }).write();
		now += 11_000;
		await until(() => review.steps().length > 0);
		await settle();
		expect([theirs.steps(), unread.steps()]).toEqual([[], []]);
	});

	it("shows the steps of a run that was over before its log was found", async () => {
		let now = Date.now();
		const chat = openChat(newTracker(() => now));
		chat.start("t1", PLUM);
		new Log("resumed", { at: now }).write(6);
		now += 20_000;
		chat.end("t1");
		await until(() => chat.last()?.durationMs === 7832);
		expect(chat.last()?.state).toBe("done");
		expect(chat.says()).toEqual(["ok"]);
	});

	it("shows both halves of a run and its resume that were over before the log was found", async () => {
		let now = Date.now();
		const chat = openChat(newTracker(() => now));
		chat.start("t1", `${PLUM} && codex exec resume --last "Which word? One word."`);
		new Log("resumed", { at: now }).write();
		now += 20_000;
		chat.end("t1");
		await until(() => chat.last()?.durationMs === 4800);
		await settle();
		expect(chat.says()).toEqual(["ok", "plum"]);
		expect(chat.last()?.state).toBe("done");
	});

	it("does not show what another terminal makes of the session after Stop", async () => {
		let now = Date.now();
		const chat = openChat(newTracker(() => now));
		chat.start("t1", PLUM);
		const log = new Log("resumed", { at: now }).write(5);
		await until(() => chat.steps().length > 0);
		chat.push(STOPPED);
		const seen = chat.events.length;
		now += 9000;
		// It was killed: its end is never written.
		log.lines.shift();
		log.write();
		await settle();
		expect(chat.says()).not.toContain("plum");
		expect(chat.events.slice(seen).filter((e) => e.kind === "agent-run" && e.state === "running")).toEqual([]);
	});

	it("leaves a finished run's model alone when the session goes on elsewhere", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `${PLUM} && sleep 60`);
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		const seen = chat.events.length;
		for (const [i, line] of log.lines.entries()) log.lines[i] = line.replaceAll(ASTRA, "gpt-5.5");
		log.write();
		await settle();
		expect(chat.events).toHaveLength(seen);
	});

	it("shows nothing of the session --last names until its own prompt is there", async () => {
		const log = new Log("resumed", { at: Date.now() - 3_600_000, exec: false }).write(6);
		const chat = openChat(newTracker());
		chat.start("t1", 'sleep 30; codex exec resume --last "Go on with it"');
		await settle();
		log.later(3_600_000).write();
		await settle();
		expect(chat.steps()).toEqual([]);
		chat.end("t1");
		expect(chat.last()?.state).toBe("done");
	});

	it("passes over a turn someone else adds before the command's own resume", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `${PLUM} && sleep 30 && codex exec resume --last "Go on with it"`);
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		const theirs = [...log.lines];
		log.write();
		await settle();
		expect(chat.says()).toEqual(["ok"]);
		log.lines.push(...theirs.map((line) => line.replace("Which word? One word.", "Go on with it").replace('"plum"', '"mine"')));
		log.later(1000).write();
		await until(() => chat.last()?.durationMs === 4800);
		expect(chat.says()).toEqual(["ok", "mine"]);
	});

	it("holds a resume to the prompt in its file, to its own pipes, and to a prompt at all", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "next.md"), "Go on with it");
			const log = new Log("resumed", { at: Date.now() - 3_600_000, cwd: files }).write(6);
			const piped = new Log("resumed", { at: Date.now() - 3_600_000, cwd: files }).write(6);
			const silent = new Log("resumed", { at: Date.now() - 3_600_000, cwd: files }).write(6);
			const chat = openChat(newTracker(), files);
			chat.start("t1", `sleep 9; codex exec resume ${log.id} - < next.md`);
			chat.start("t2", `sleep 9; codex exec resume ${piped.id} "Which word?"`);
			chat.start("t3", `sleep 9; codex exec resume ${silent.id} "Which word? One word."`);
			await settle();
			log.later(3_600_000).write();
			for (const [i, line] of piped.lines.entries()) piped.lines[i] = line.replace("Which word? One word.", "Which word?\\n\\n<stdin>\\nsecret\\n</stdin>");
			piped.later(3_600_000).write();
			silent.lines.splice(2, 1);
			silent.later(3_600_000).write();
			await settle();
			expect(chat.steps()).toEqual([]);
			writeFileSync(join(files, "next.md"), "Which word? One word.");
			const again = new Log("resumed", { at: Date.now() - 3_600_000, cwd: files }).write(6);
			chat.start("t4", `codex exec resume ${again.id} - < next.md`);
			await settle();
			again.later(3_600_000).write();
			await until(() => chat.says().includes("plum"));
		}));

	it("lets two chats resume one session one after the other", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		const log = new Log("resumed", { at: Date.now() - 3_600_000 }).write(6);
		const turn = [...log.lines];
		one.start("t1", `codex exec resume ${log.id} "Which word? One word."`);
		other.start("t1", `sleep 9; codex exec resume ${log.id} "And another?"`);
		await settle();
		log.later(3_600_000).write();
		await until(() => one.last()?.state === "done");
		log.lines.push(...turn.map((line) => line.replace("Which word? One word.", "And another?").replace('"plum"', '"pear"')));
		log.later(3_610_000).write();
		await until(() => other.last()?.state === "done");
		expect([one.says(), other.says()]).toEqual([["plum"], ["pear"]]);
	});

	it("leaves a new log to the chat that opened it when another resumes that session", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		one.start("t1", PLUM);
		const log = new Log("resumed").write(1);
		other.start("t1", `sleep 9; codex exec resume ${log.id} "Which word? One word."`);
		await settle();
		log.write(5);
		await until(() => one.last()?.state === "done");
		expect([one.says(), other.says()]).toEqual([["ok"], []]);
	});

	it("does not take a model named by one of two chats for proof", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		one.start("t1", `sleep 15; codex exec -m ${ASTRA} "${EDIT_PROMPT}"`);
		other.start("t1", `codex exec "${EDIT_PROMPT}"`);
		new Log("edit").write();
		await settle();
		expect([one.steps(), other.steps()]).toEqual([[], []]);
	});

	it("does not count a pipe out of Codex as one into it", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "Review this" < /dev/null | tee log.txt');
		new Log("edit", { prompt: "Review this\n\n<stdin>\nsecret\n</stdin>" }).write();
		await settle();
		expect(chat.steps()).toEqual([]);
	});

	it("prefers the command's own prompt file though both are new", () =>
		inFolder(async (files) => {
			const [own, other] = [join(files, "own"), join(files, "other")];
			for (const dir of [own, other]) mkdirSync(dir);
			const chat = openChat(newTracker(), own);
			chat.start("t1", "sleep 1; codex exec - < task.md");
			await settle();
			writeFileSync(join(own, "task.md"), "Do the thing this chat asked for");
			writeFileSync(join(other, "task.md"), EDIT_PROMPT);
			new Log("edit", { cwd: other }).write();
			await settle();
			expect(chat.steps()).toEqual([]);
		}));

	it("does not show a later turn of others in a log it finds after Stop", async () => {
		let now = Date.now();
		const chat = openChat(newTracker(() => now));
		chat.start("t1", PLUM);
		const log = new Log("resumed", { at: now }).write(5);
		now += 9000;
		chat.push(STOPPED);
		log.lines.shift();
		log.later(10_000).write();
		now += 20_000;
		await until(() => chat.says().length > 0);
		await settle();
		expect(chat.says()).toEqual(["ok"]);
		expect(chat.last()?.state).toBe("cancelled");
	});

	it("keeps a run that still works apart from another chat's resume of its session", async () => {
		const tracker = newTracker();
		const one = openChat(tracker);
		const other = openChat(tracker);
		one.start("t1", PLUM);
		const log = new Log("resumed").write(4);
		await until(() => one.last()?.model === ASTRA);
		other.start("t1", `codex exec resume ${log.id} "Which word? One word."`);
		await settle();
		log.write(2);
		await until(() => one.last()?.state === "done");
		await settle();
		expect([one.says(), other.says()]).toEqual([["ok"], []]);
		log.write();
		await until(() => other.last()?.state === "done");
		expect([one.says(), other.says()]).toEqual([["ok"], ["plum"]]);
	});

	it("shows a session another subagent resumes under that subagent", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", PLUM, { parent: "a" });
		const log = new Log("resumed").write(6);
		await until(() => chat.last()?.state === "done");
		chat.end("t1");
		chat.start("t2", `codex exec resume ${log.id} "Which word? One word."`, { parent: "b" });
		await settle();
		log.write();
		await until(() => chat.ids().length === 2 && chat.last(chat.ids()[1])?.state === "done");
		expect(chat.ids().map((id) => chat.last(id)?.parentToolUseId)).toEqual(["a", "b"]);
		expect(chat.says(chat.ids()[1])).toEqual(["plum"]);
	});

	it("ends every run when Codex itself is gone", () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "check tests"');
		chat.push(TURN_END);
		expect(chat.last()?.state).toBe("running");
		chat.push({ kind: "run-error", sessionId: "s", reason: "codex-exited", message: "Codex stopped." });
		expect(chat.last()?.state).toBe("cancelled");
	});

	it("leaves a run that failed well before Stop a failure", () => {
		let now = Date.now();
		const chat = openChat(newTracker(() => now));
		chat.start("t1", 'codex exec "check tests"');
		chat.end("t1", { isError: true });
		now += 4000;
		chat.push(STOPPED);
		expect(chat.last()?.state).toBe("failed");
	});
});

describe("ExecTracker: background and Stop", () => {
	it("follows a background run past its turn's end", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		chat.end("t1", { launched: true });
		expect(chat.last()).toMatchObject({ state: "running", background: true });
		expect(chat.last()).not.toHaveProperty("effort");
		chat.push({ kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null });
		const log = new Log("edit").write(5);
		await until(() => chat.says().length === 1);
		expect(chat.last()?.effort).toBe("low");
		log.write();
		await until(() => chat.last()?.state === "done");
		const before = chat.runs().length;
		chat.push({ kind: "task-state", sessionId: "s", toolUseId: "t1", state: "done" });
		expect(chat.runs()).toHaveLength(before);
	});

	it("cancels a background run whose task was cancelled, before that event", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${KILLED_PROMPT}"`);
		chat.push({ kind: "task-state", sessionId: "s", toolUseId: "t1", state: "running" });
		expect(chat.last()?.background).toBe(true);
		new Log("killed").write();
		await until(() => chat.says().length === 1);
		chat.push({ kind: "task-state", sessionId: "s", toolUseId: "t1", state: "cancelled" });
		expect(chat.last()?.state).toBe("cancelled");
		expect(chat.events.at(-1)?.kind).toBe("task-state");
	});

	it("on Stop cancels the turn's runs, and tells again of a background one that writes on", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`, { description: "Back" });
		chat.end("t1", { launched: true });
		const log = new Log("edit").write(4);
		await until(() => chat.last()?.model === ASTRA);
		chat.start("t2", 'codex exec "something else"', { description: "Front" });
		const [back, front] = chat.ids();
		chat.push({ kind: "turn-cancelled", sessionId: "s", durationMs: 1 });
		expect(chat.last(front)?.state).toBe("cancelled");
		expect(chat.events.at(-1)?.kind).toBe("turn-cancelled");
		await settle();
		expect(chat.events.at(-1)?.kind).toBe("turn-cancelled");
		log.write(1);
		await until(() => chat.says(back).length === 1);
		expect(chat.events.slice(-2)).toMatchObject([{ kind: "agent-run", runId: back, state: "running", background: true }, { kind: "agent-run-step" }]);
	});

	it("calls a run cancelled when Stop ended its command with an error first", () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "say hi"');
		chat.end("t1", { isError: true });
		chat.push({ kind: "turn-cancelled", sessionId: "s", durationMs: 1 });
		expect(chat.last()?.state).toBe("cancelled");
	});

	it("leaves a failure of an earlier turn a failure on Stop", () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "one"');
		chat.end("t1", { isError: true });
		chat.push(TURN_END);
		chat.start("t2", 'codex exec "two"');
		chat.push(STOPPED);
		expect(chat.ids().map((id) => chat.last(id)?.state)).toEqual(["failed", "cancelled"]);
	});

	it("counts a background subagent's runs as background, and ends them with it", () => {
		const chat = openChat(newTracker());
		chat.push({ kind: "tool-start", sessionId: "s", toolUseId: "task", name: "Task", input: {}, parentToolUseId: null });
		chat.start("t1", 'codex exec "one"', { parent: "task" });
		expect(chat.last()?.background).toBe(false);
		chat.end("task", { launched: true });
		expect(chat.last()?.background).toBe(true);
		chat.start("t2", 'codex exec "two"', { parent: "task" });
		expect(chat.last()?.background).toBe(true);
		chat.push({ kind: "turn-cancelled", sessionId: "s", durationMs: 1 });
		expect(chat.ids().map((id) => chat.last(id)?.state)).toEqual(["running", "running"]);
		chat.push({ kind: "task-state", sessionId: "s", toolUseId: "task", state: "cancelled" });
		expect(chat.ids().map((id) => chat.last(id)?.state)).toEqual(["cancelled", "cancelled"]);
	});

	it("shows a run its command left behind as working, however long it is silent", async () => {
		const chat = openChat(slowTracker(1000));
		chat.start("t1", `codex exec "${EDIT_PROMPT}" > out.log 2>&1 &`);
		chat.end("t1");
		expect(chat.last()).toMatchObject({ state: "running", background: true });
		const log = new Log("edit").write(5);
		await pass(3000, 1000);
		expect(chat.says()).toHaveLength(1);
		await pass(600_000, 1000);
		expect(chat.last()?.state).toBe("running");
		log.write();
		await pass(3000, 1000);
		expect(chat.last()).toMatchObject({ state: "done", durationMs: 19332 });
	});

	it("gives up on a run left behind only after half an hour of silence", async () => {
		const chat = openChat(slowTracker(10_000));
		chat.start("t1", `codex exec "${KILLED_PROMPT}" & sleep 10`);
		const log = new Log("killed").write(5);
		await pass(20_000, 10_000);
		chat.end("t1");
		await pass(25 * 60_000, 10_000);
		log.write();
		await pass(25 * 60_000, 10_000);
		expect(chat.last()?.state).toBe("running");
		await pass(6 * 60_000, 10_000);
		expect(chat.last()?.state).toBe("failed");
	});

	it("waits a moment before calling a run failed when its command may have left it behind", async () => {
		const chat = openChat(slowTracker(1000));
		chat.start("t1", `codex exec "${KILLED_PROMPT}" & wait`);
		new Log("killed").write();
		await pass(2000, 1000);
		chat.end("t1");
		expect(chat.last()?.state).toBe("running");
		await pass(8000, 1000);
		expect(chat.last()?.state).toBe("failed");
	});

	it("keeps a command that outlives its turn open, told before the turn's end", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		chat.push(TURN_END);
		expect(chat.events.slice(-2)).toMatchObject([{ kind: "agent-run", state: "running", background: true }, { kind: "turn-end" }]);
		new Log("edit").write();
		await until(() => chat.last()?.state === "done");
		chat.end("t1");
		expect(chat.last()).toMatchObject({ state: "done", durationMs: 19332 });
	});

	it("tells again of a background run whose subagent ended, right after that", () => {
		const chat = openChat(newTracker());
		chat.push({ kind: "tool-start", sessionId: "s", toolUseId: "task", name: "Task", input: {}, parentToolUseId: null });
		chat.start("t1", 'codex exec "one"', { parent: "task" });
		chat.end("t1", { launched: true });
		chat.end("task", { isError: true });
		expect(chat.events.slice(-2)).toMatchObject([{ kind: "tool-end", toolUseId: "task" }, { kind: "agent-run", state: "running", background: true }]);
	});

	it("does not end a turn's runs for a message that was refused", () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec "one"');
		chat.push({ kind: "run-error", sessionId: "s", reason: "bad-image", message: "" });
		expect(chat.last()?.state).toBe("running");
	});

	it("forgets the oldest of very many finished runs", async () => {
		const chat = openChat(newTracker());
		chat.start("t0", 'codex exec "say hi"');
		const log = new Log("failed").write();
		await until(() => chat.last()?.state === "failed");
		chat.end("t0");
		const others = (count: number, name: string): void => {
			for (let i = 0; i < count; i++) {
				chat.start(`${name}${i}`, 'codex exec "nothing"');
				chat.end(`${name}${i}`);
			}
		};
		others(150, "a");
		chat.start("r1", `codex exec resume ${log.id} "again"`);
		expect(chat.last()?.runId).toBe(chat.ids()[0]);
		chat.end("r1");
		others(210, "b");
		const before = chat.ids().length;
		chat.start("r2", `codex exec resume ${log.id} "again"`);
		expect(chat.ids()).toHaveLength(before + 1);
	});

	it("says nothing once the chat is closed", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		const log = new Log("edit").write(5);
		await until(() => chat.says().length === 1);
		chat.dispose();
		const count = chat.events.length;
		log.write();
		await settle();
		expect(chat.events).toHaveLength(count);
	});
});

describe("ExecTracker: whose log it is, where prompts are alike", () => {
	const hourAgo = (): number => Date.now() - 3_600_000;
	/** One session with a turn done an hour ago, and a function that adds a turn now. */
	const session = (cwd = CWD) => {
		const log = new Log("resumed", { at: hourAgo(), cwd }).write(6);
		const turn = [...log.lines];
		log.lines.length = 0;
		let late = 3_600_000;
		const ask = (prompt: string, answer: string): void => {
			log.lines.push(...turn.map((line) => line.replace("Which word? One word.", prompt).replace('"plum"', `"${answer}"`)));
			log.later((late += 5000)).write();
		};
		return { id: log.id, ask };
	};

	it.each([
		["Calculate 10+5", "Calculate 10-5"],
		["Read src/a.ts", "Read src-a.ts"],
		["Review the C++ code", "Review the C# code"],
		["Corrige le r\u00e9sum\u00e9", "Corrige le r\u00e8sum\u00e8"],
	])("tells the resumes '%s' and '%s' of one session apart", async (first, second) => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		const { id, ask } = session();
		one.start("t1", `codex exec resume ${id} "${first}"`);
		other.start("t1", `codex exec resume ${id} "${second}"`);
		await settle();
		ask(first, "one");
		await until(() => one.last()?.state === "done");
		ask(second, "two");
		await until(() => other.last()?.state === "done");
		expect([one.says(), other.says()]).toEqual([["one"], ["two"]]);
	});

	it.each([
		["Tell caf\u00e9 owners about the new menu", "Tell caf? owners about the new menu"],
		["Tell caf\u00e9 owners about the new menu", "Tell caf\u00c3\u00a9 owners about the new menu"],
		["Say \\\"hello there\\\" to everyone", "Say hello there to everyone"],
		["Tidy C:\\work\\one and its tests", "Tidy C:\\\\work\\\\one and its tests"],
	])("still knows '%s' once a shell made '%s' of it", async (asked, logged) => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${asked}"`);
		new Log("edit", { prompt: logged }).write();
		await until(() => chat.last()?.state === "done");
		expect(chat.says().length).toBeGreaterThan(0);
	});

	it("holds a resume to the file it is given besides its prompt", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "a.md"), "alpha");
			writeFileSync(join(files, "b.md"), "beta");
			const tracker = newTracker();
			const [one, other] = [openChat(tracker, files), openChat(tracker, files)];
			const { id, ask } = session(files);
			one.start("t1", `codex exec resume ${id} "Review this" < a.md`);
			other.start("t1", `sleep 5; codex exec resume ${id} "Review this" < b.md`);
			await settle();
			ask("Review this\\n\\n<stdin>\\nalpha\\n</stdin>", "about alpha");
			await until(() => one.last()?.state === "done");
			ask("Review this\\n\\n<stdin>\\nbeta\\n</stdin>", "about beta");
			await until(() => other.last()?.state === "done");
			expect([one.says(), other.says()]).toEqual([["about alpha"], ["about beta"]]);
		}));

	it("gives a turn that two chats ask for word for word to neither, and never to both", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		const { id, ask } = session();
		one.start("t1", `codex exec resume ${id} "continue"`);
		other.start("t1", `sleep 15; codex exec resume ${id} "continue"`);
		await settle();
		ask("continue", "first");
		await settle();
		expect([one.says(), other.says()]).toEqual([[], []]);
	});

	it("gives a turn to the chat whose words are its own, not also to one that only may have asked it", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		const { id, ask } = session();
		other.start("t1", `sleep 15; codex exec resume ${id} "Review $file"`);
		one.start("t1", `codex exec resume ${id} "Review src/a.ts"`);
		await settle();
		ask("Review src/a.ts", "first");
		await until(() => one.last()?.state === "done");
		await settle();
		expect([one.says(), other.says()]).toEqual([["first"], []]);
	});

	it("gives turns asked twice in one chat out in their order", async () => {
		const chat = openChat(newTracker());
		const { id, ask } = session();
		chat.start("t1", `codex exec resume ${id} "continue"`, { parent: "a" });
		await settle();
		chat.start("t2", `sleep 15; codex exec resume ${id} "continue"`, { parent: "b" });
		await settle();
		ask("continue", "first");
		await until(() => chat.says().length === 1);
		ask("continue", "second");
		await until(() => chat.says().length === 2);
		expect(chat.ids().map((run) => chat.says(run))).toEqual([["first"], ["second"]]);
	});

	it("does not give a loop what another chat may have started", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		one.start("t1", 'for f in a b; do codex exec "Check all links in $f" > "$f.log" 2>&1 & done');
		one.end("t1");
		for (const f of ["a", "b"]) new Log("edit", { prompt: `Check all links in ${f}` }).write();
		await until(() => one.ids().length === 2 && one.ids().every((run) => one.last(run)?.state === "done"));
		const before = one.steps().length;
		other.start("t1", 'f=c; echo "Check all links in $f" | codex exec -');
		new Log("edit", { prompt: "Check all links in c" }).write();
		await settle();
		expect(one.ids()).toHaveLength(2);
		expect(one.steps()).toHaveLength(before);
	});

	it.each([
		["cat task.md | codex exec -", "Fix tests"],
		["codex exec - < task.md", "Fix tests"],
		['codex exec "Fix tests"', "Fix tests"],
		[`codex exec "${EDIT_PROMPT}"`, EDIT_PROMPT],
	])("does not take the same prompt in another chat's folder for that of %s", (command, prompt) =>
		inFolder(async (files) => {
			const [own, other] = [join(files, "own"), join(files, "other")];
			for (const dir of [own, other]) mkdirSync(dir);
			writeFileSync(join(own, "task.md"), prompt);
			const tracker = newTracker();
			const [one, two] = [openChat(tracker, own), openChat(tracker, other)];
			one.start("t1", `sleep 15; ${command}`);
			two.start("t1", `make-prompt | codex exec -`);
			new Log("edit", { cwd: other, prompt }).write();
			await settle();
			expect(one.steps()).toEqual([]);
		}));

	it("holds a prompt with a variable to its file too, in a resume and in a new run", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "a.md"), "alpha");
			const chat = openChat(newTracker(), files);
			const { id, ask } = session(files);
			chat.start("t1", `codex exec resume ${id} "Review $file" < a.md`);
			await settle();
			ask("Review src/a.ts\\n\\n<stdin>\\nbeta\\n</stdin>", "theirs");
			ask("Review src/a.ts", "nothing piped");
			await settle();
			expect(chat.says()).toEqual([]);
			ask("Review src/a.ts\\n\\n<stdin>\\nalpha\\n</stdin>", "ours");
			await until(() => chat.says().length > 0);
			expect(chat.says()).toEqual(["ours"]);

			for (const [i, asked] of ['"Review $file"', '"$prompt"'].entries()) {
				chat.start(`n${i}`, `codex exec ${asked} < a.md`);
				new Log("edit", { cwd: files, prompt: "Review src/b.ts\n\n<stdin>\nalpha\n</stdin>" }).write();
				await until(() => chat.last(chat.ids().at(-1))?.state === "done");
			}
			expect(chat.ids()).toHaveLength(3);
		}));

	it("finds the session --last means behind any number of newer ones", async () => {
		const { id, ask } = session();
		const later = Date.now() - 1_800_000;
		for (let i = 0; i < 130; i++) {
			const log = new Log("failed", { at: later + i * 1000 }).write(1);
			utimesSync(log.file, new Date(later), new Date(later));
		}
		const chat = openChat(newTracker());
		chat.start("t1", 'codex exec resume --last "Which fruit?"');
		await sleep(400);
		ask("Which fruit?", "plum");
		await until(() => chat.says().length > 0);
		expect(id).not.toBe("");
	});

	it("leaves a resume alone when nothing tells which of two chats piped the text", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		const { id, ask } = session();
		one.start("t1", `make-a | codex exec resume ${id} "Review this"`);
		other.start("t1", `make-b | codex exec resume ${id} "Review this"`);
		await settle();
		ask("Review this\\n\\n<stdin>\\nalpha\\n</stdin>", "about alpha");
		await settle();
		expect([one.says(), other.says()]).toEqual([[], []]);
	});

	it("holds a resume with a variable in its prompt to the words around it", async () => {
		const chat = openChat(newTracker());
		const { id, ask } = session();
		chat.start("t1", `codex exec resume ${id} "Review $file for slow loops"`);
		await settle();
		ask("Read src/a.ts", "theirs");
		await settle();
		expect(chat.says()).toEqual([]);
		ask("Review src/a.ts for slow loops", "ours");
		await until(() => chat.says().length > 0);
		expect(chat.says()).toEqual(["ours"]);
	});

	it("does not take a prompt that only holds the command's words somewhere", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'sleep 30; codex exec "Review changes in $file"');
		new Log("edit", { prompt: "Do not review changes in vendor/" }).write();
		await settle();
		expect(chat.steps()).toEqual([]);
		new Log("edit", { prompt: "Review changes in src/a.ts" }).write();
		await until(() => chat.last()?.state === "done");
	});

	it("does not know a prompt by half its words in another folder", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'sleep 30; codex exec "Review changes in $file"');
		new Log("edit", { prompt: "Review changes in src/a.ts", cwd: folder("/other/place") }).write();
		await settle();
		expect(chat.steps()).toEqual([]);
	});

	it("does not read a prompt file in the folder of another chat's run", () =>
		inFolder(async (files) => {
			const [own, other] = [join(files, "own"), join(files, "other")];
			for (const dir of [own, other]) mkdirSync(dir);
			writeFileSync(join(other, "task.md"), EDIT_PROMPT);
			const tracker = newTracker();
			const [one, two] = [openChat(tracker, own), openChat(tracker, other)];
			one.start("t1", 'sleep 30; echo "Review service A" > task.md; codex exec - < task.md');
			two.start("t1", "make-prompt | codex exec -");
			new Log("edit", { cwd: other }).write();
			await settle();
			expect(one.steps()).toEqual([]);
		}));

	it("still finds the prompt file where an earlier command moved the shell to", () =>
		inFolder(async (files) => {
			const sub = join(files, "sub");
			mkdirSync(sub);
			writeFileSync(join(sub, "task.md"), EDIT_PROMPT);
			const chat = openChat(newTracker(), files);
			chat.start("t1", "codex exec - < task.md");
			new Log("edit", { cwd: sub }).write();
			await until(() => chat.last()?.state === "done");
			expect(chat.steps().length).toBeGreaterThan(0);
		}));

	it("follows a run in a folder the command itself goes to by a variable", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "task.md"), EDIT_PROMPT);
			const chat = openChat(newTracker());
			chat.start("t1", 'cd "$dir" && codex exec "$(cat task.md)"');
			new Log("edit", { cwd: files }).write();
			await until(() => chat.last()?.state === "done");
			expect(chat.steps().length).toBeGreaterThan(0);
		}));

	it("does not wait for a resume that is long over", async () => {
		const chat = openChat(slowTracker(10_000));
		const { id, ask } = session();
		// The session is looked for on the disk, in real time.
		const found = async (): Promise<void> => {
			for (const since = performance.now(); performance.now() - since < 300; ) await new Promise((done) => setImmediate(done));
		};
		chat.start("t1", `codex exec resume ${id} "never asked"`);
		await found();
		chat.end("t1");
		await pass(90_000, 10_000);
		chat.start("t2", `codex exec resume ${id} "Review $file for slow loops"`, { parent: "p" });
		await found();
		await pass(20_000, 10_000);
		ask("Review src/a.ts for slow loops", "ours");
		await pass(20_000, 10_000);
		expect(chat.says()).toEqual(["ours"]);
	});

	it("reads a redirected file where the shell is, not where -C sends Codex", () =>
		inFolder(async (files) => {
			const repo = join(files, "repo");
			mkdirSync(repo);
			writeFileSync(join(files, "next.md"), "Which word? One word.");
			writeFileSync(join(repo, "next.md"), "Something else entirely");
			const chat = openChat(newTracker(), files);
			const { id, ask } = session(repo);
			chat.start("t1", `codex -C repo exec resume ${id} - < next.md`);
			await settle();
			ask("Something else entirely", "theirs");
			ask("Which word? One word.", "ours");
			await until(() => chat.says().length > 0);
			await settle();
			expect(chat.says()).toEqual(["ours"]);
			writeFileSync(join(files, "new.md"), EDIT_PROMPT);
			chat.start("t2", "codex exec -C repo - < new.md");
			new Log("edit", { cwd: repo }).write();
			await until(() => chat.last(chat.ids()[1])?.state === "done");
		}));

	it("does not take a prompt its command asked already for its next resume", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `${PLUM} && codex exec resume --last "review docs" && sleep 30 && codex exec resume --last "review src"`);
		const log = new Log("resumed").write(6);
		const turn = [...log.lines];
		log.lines.length = 0;
		const ask = (prompt: string, answer: string, late: number): void => {
			log.lines.push(...turn.map((line) => line.replace("Which word? One word.", prompt).replace('"plum"', `"${answer}"`)));
			log.later(late).write();
		};
		await until(() => chat.says().length === 1);
		ask("review docs", "docs", 1000);
		await until(() => chat.says().length === 2);
		ask("review docs", "not ours", 9000);
		await settle();
		ask("review src", "src", 20_000);
		await until(() => chat.says().includes("src"));
		expect(chat.says()).toEqual(["ok", "docs", "src"]);
	});

	it("takes --last as the session of the folder that was written to last, another chat's too", async () => {
		const tracker = newTracker();
		const [one, other] = [openChat(tracker), openChat(tracker)];
		one.start("t1", PLUM);
		new Log("resumed").write(6);
		await until(() => one.last()?.state === "done");
		one.end("t1");
		await sleep(30);
		other.start("t1", 'codex exec "Remember the word pear."');
		const log = new Log("resumed", { prompt: "Remember the word pear." }).write(6);
		await until(() => other.last()?.state === "done");
		other.end("t1");
		one.start("t2", 'codex exec resume --last "Which fruit?"');
		await settle();
		for (const [i, line] of log.lines.entries()) log.lines[i] = line.replace("Remember the word pear.", "Which fruit?");
		log.later(1000).write();
		await until(() => one.says().length === 2);
		expect(one.ids()).toHaveLength(2);
		expect(one.says(one.ids()[1])).toEqual(["plum"]);
	});
});

describe("ExecTracker: runs that end apart from their command", () => {
	it("does not end what a background agent runs when the agent that started it is done", async () => {
		const chat = openChat(newTracker());
		chat.push({ kind: "tool-start", sessionId: "s", toolUseId: "a", name: "Task", input: {}, parentToolUseId: null });
		chat.push({ kind: "tool-start", sessionId: "s", toolUseId: "b", name: "Task", input: {}, parentToolUseId: "a" });
		chat.end("b", { launched: true });
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`, { parent: "b" });
		const log = new Log("edit").write(5);
		await until(() => chat.says().length === 1);
		chat.end("a");
		expect(chat.last()?.state).toBe("running");
		log.write();
		await until(() => chat.last()?.state === "done");
		expect(chat.last()?.durationMs).toBe(19332);
	});

	it("finds the session of a resume whose command was over at once", async () => {
		const chat = openChat(newTracker());
		const log = new Log("resumed", { at: Date.now() - 3_600_000 }).write(6);
		chat.start("t1", `codex exec resume ${log.id} "Which word? One word." > out.log 2>&1 &`);
		chat.end("t1");
		await settle();
		log.later(3_600_000).write();
		await until(() => chat.last()?.state === "done");
		expect(chat.says()).toEqual(["plum"]);
	});

	it("shows every agent a loop left in the background, though it ended before their logs came", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", 'for f in a b; do codex exec "Check all links in $f" > "$f.log" 2>&1 & done');
		chat.end("t1");
		await sleep(POLL * 3);
		const logs = ["a", "b"].map((f) => new Log("edit", { prompt: `Check all links in ${f}` }).write(5));
		await until(() => chat.ids().length === 2 && chat.says().length === 2);
		expect(chat.ids().map((id) => chat.last(id))).toMatchObject([{ state: "running", background: true }, { state: "running", background: true }]);
		for (const log of logs) log.write();
		await until(() => chat.ids().every((id) => chat.last(id)?.state === "done"));
	});

	it("stops looking for more of a loop's agents soon after it ended", async () => {
		const chat = openChat(slowTracker(1000));
		chat.start("t1", 'for f in a b; do codex exec "Check all links in $f" > "$f.log" 2>&1 & done');
		chat.end("t1");
		new Log("edit", { prompt: "Check all links in a" }).write(5);
		await pass(15_000, 1000);
		new Log("edit", { prompt: "Check all links in b" }).write();
		await pass(5000, 1000);
		expect(chat.ids()).toHaveLength(1);
	});

	it("knows a run whose process id is kept as one left behind", async () => {
		const chat = openChat(slowTracker(1000));
		chat.start("t1", `codex exec "${EDIT_PROMPT}" > out.log 2>&1 & pid=$!; sleep 10; echo "$pid"`);
		const log = new Log("edit").write(5);
		await pass(3000, 1000);
		chat.end("t1");
		await pass(60_000, 1000);
		expect(chat.last()?.state).toBe("running");
		log.write();
		await pass(3000, 1000);
		expect(chat.last()?.state).toBe("done");
	});

	it("reads a short prompt that is piped from a file", () =>
		inFolder(async (files) => {
			writeFileSync(join(files, "task.md"), "Fix tests\n");
			const chat = openChat(newTracker(), files);
			chat.start("t1", "cat task.md | codex exec -");
			new Log("edit", { prompt: "Fix tests", cwd: files }).write();
			await until(() => chat.last()?.state === "done");
			expect(chat.steps().length).toBeGreaterThan(0);
		}));

	it("says when each step was", async () => {
		const chat = openChat(newTracker());
		chat.start("t1", `codex exec "${EDIT_PROMPT}"`);
		const log = new Log("edit");
		const times = new Set(log.lines.map((line) => Date.parse(JSON.parse(line).timestamp)));
		log.write();
		await until(() => chat.last()?.state === "done");
		const told = chat.steps().map((step) => step.at);
		expect(told.every((at) => at !== undefined && times.has(at))).toBe(true);
		expect(new Set(told).size).toBeGreaterThan(2);
	});
});
