import type { UiEvent } from "../../../main/claude/events.ts";
import type { LeadLookup } from "../map-scenes.ts";
import { randomFrom } from "../world/motion.ts";
import { EMPTY_TREE, applyChatEvent, chatRootId, endChat, type AgentTree, type ChatMeta } from "../tree.ts";

/**
 * Dev builds only: a made-up orchestrator with up to twelve agents, for
 * looking at the live map without spending a token. It sends the events a
 * real team would through the real tree, so what the map shows takes the same
 * way as in use. All of it is sample data.
 */

type Job = {
	readonly title: string;
	readonly agent: ChatMeta["agent"];
	readonly model: string;
	readonly steps: readonly Step[];
	/** Its agent is started by the agent of this job instead of by the orchestrator. */
	readonly under?: number;
	/** Stops to ask the user something, once. */
	readonly asks?: boolean;
	/** Fails the first time and is sent back to work. */
	readonly stumbles?: boolean;
};
type Step = readonly [tool: string, input: Readonly<Record<string, string>>] | string;

const read = (file_path: string): Step => ["Read", { file_path }];
const edit = (file_path: string): Step => ["Edit", { file_path }];
const write = (file_path: string): Step => ["Write", { file_path }];
const bash = (command: string): Step => ["Bash", { command }];
const grep = (pattern: string): Step => ["Grep", { pattern }];

export const JOBS: readonly Job[] = [
	{ title: "Write the release notes", agent: "claude", model: "sonnet", steps: [read("docs/changelog.md"), bash("git log --oneline v1.2..HEAD"), write("docs/release-1.3.md"), edit("docs/release-1.3.md")] },
	{ title: "Draw the new welcome picture", agent: "codex", model: "gpt-astra", steps: [read("src/onboarding/welcome.tsx"), read("docs/brand.md"), write("src/assets/welcome.svg"), edit("src/assets/welcome.svg")] },
	{ title: "Map every IPC channel", agent: "agy", model: "gemini-3.8-flash", steps: [grep("ipcMain.handle"), read("src/preload/index.ts"), grep("contextBridge"), write("docs/ipc.md")], asks: true },
	{ title: "Rebuild the sign-in page", agent: "codex", model: "gpt-5.5-codex", steps: [read("phone/app/sign-in.ts"), edit("phone/app/sign-in.ts"), bash("npm test -- sign-in"), edit("phone/app/session.ts"), bash("npm test -- sign-in")], stumbles: true },
	{ title: "Translate the settings", agent: "claude", model: "api:local:qwen3-32b", steps: [read("src/settings/en.json"), write("src/settings/fr.json"), write("src/settings/ar.json")] },
	{ title: "Read the installer's log", agent: "claude", model: "haiku", under: 3, steps: [grep("ERR_UPDATER"), "The updater gives up after one try when there is no network.", read("logs/install.log")] },
	{ title: "Test the updater offline", agent: "claude", model: "haiku", steps: [bash("npx vitest run src/main/updates"), read("src/main/updates/check.ts"), edit("src/main/updates/check.ts"), bash("npx vitest run src/main/updates")] },
	{ title: "Check the licences", agent: "agy", model: "gemini-3.8-flash", steps: [read("THIRD-PARTY-NOTICES.md"), bash("npm ls --all"), edit("THIRD-PARTY-NOTICES.md")] },
	{ title: "Redraw the tray icons", agent: "codex", model: "gpt-astra", steps: [read("build/icon.svg"), write("build/tray-16.png"), write("build/tray-32.png")] },
	{ title: "Review the URL rules", agent: "claude", model: "sonnet", under: 0, steps: [grep("isSafeUrl"), "Two rules overlap; the second one never matches.", read("src/main/urls.ts")] },
	{ title: "Speed up the file tree", agent: "codex", model: "gpt-5.5-codex", steps: [read("src/explorer/tree.ts"), bash("npm run bench"), edit("src/explorer/tree.ts"), bash("npm run bench")] },
	{ title: "Tidy the test fixtures", agent: "claude", model: "api:local:qwen3-32b", steps: [grep("fixture"), edit("src/test/fixtures.ts"), bash("npm test")] },
];

const LEAD: ChatMeta = { chatId: "demo-lead", title: "Ship the 1.3 release", agent: "claude", model: "opus" };
const FIRST_START_MS = 1700;
const START_EVERY_MS = 620;
const STEP_MS = 1500;
const STEP_VARIES_MS = 2300;
const ASK_MS = 5500;
const COMPOSE_MS = 5200;
/** The team rests this long before it starts over. */
const REST_MS = 9000;

type Cue = { readonly at: number; readonly job: number | null; readonly run: () => void };

export class DemoTeam {
	tree: AgentTree = EMPTY_TREE;
	asking: ReadonlySet<string> = new Set();
	#count: number;
	#time = 0;
	#round = 0;
	#cues: Cue[] = [];
	#started = new Set<number>();
	#isComposing = false;
	#stumbled = new Set<number>();
	#random = randomFrom(7);
	readonly #now: () => number;

	constructor(count: number, now: () => number = Date.now) {
		this.#count = count;
		this.#now = now;
		this.restart();
	}

	get leads(): LeadLookup {
		return Object.fromEntries(JOBS.map((_, job) => [this.#chat(job).chatId, LEAD.chatId]).map(([worker, lead]) => [chatRootId(worker ?? ""), chatRootId(lead ?? "")]));
	}

	get count(): number {
		return this.#count;
	}

	/** Everyone leaves and the work starts from the beginning. */
	restart(): void {
		this.#round += 1;
		this.#cues = [];
		this.#started = new Set();
		this.#stumbled = new Set();
		this.#isComposing = false;
		this.#random = randomFrom(7);
		this.asking = new Set();
		const lead = this.tree.nodes[chatRootId(LEAD.chatId)];
		this.tree = lead ? { nodes: { [lead.id]: lead }, order: [lead.id] } : EMPTY_TREE;
		this.#lead({ kind: "turn-cancelled", sessionId: "demo", durationMs: 0 });
		this.#lead({ kind: "text-delta", sessionId: "demo", text: "On it." });
		this.#later(700, null, () => this.#lead(this.#tool(["Read", { file_path: "docs/roadmap.md" }])));
		for (let job = 0; job < this.#count; job += 1) this.#later(FIRST_START_MS + job * START_EVERY_MS, job, () => this.#start(job));
	}

	/** Moves the made-up work on by `ms`. True when anything changed. */
	advance(ms: number): boolean {
		const before = this.tree;
		const { asking } = this;
		this.#time += ms;
		for (;;) {
			const next = this.#cues.findIndex((cue) => cue.at <= this.#time);
			if (next === -1) break;
			this.#cues.splice(next, 1)[0]?.run();
		}
		return before !== this.tree || asking !== this.asking;
	}

	/** Agents join at once; those over the new number leave. */
	setCount(count: number): void {
		const old = this.#count;
		this.#count = count;
		for (let job = count; job < old; job += 1) this.#remove(job);
		if (this.#isComposing && count > old) this.#recall();
		for (let job = old; job < count; job += 1) this.#later((job - old) * 200, job, () => this.#start(job));
		this.#checkAllIn();
	}

	failOne(): void {
		const job = this.#anyRunning();
		if (job !== null) this.#finish(job, "failed");
	}

	cancelOne(): void {
		const job = this.#anyRunning();
		if (job !== null) this.#finish(job, "cancelled");
	}

	finishAll(): void {
		for (let job = 0; job < this.#count; job += 1) if (!this.#started.has(job)) this.#start(job);
		// Whoever has an agent of its own hears from it first.
		for (const job of [...this.#started].sort((a, b) => Number(JOBS[b]?.under !== undefined) - Number(JOBS[a]?.under !== undefined))) if (this.#isRunning(job)) this.#finish(job, "done");
	}

	#later(ms: number, job: number | null, run: () => void): void {
		this.#cues.push({ at: this.#time + ms, job, run });
	}

	#lead(event: UiEvent): void {
		this.tree = applyChatEvent(this.tree, LEAD, event, this.#now());
	}

	#chat(job: number): ChatMeta {
		const { title = "", agent = "claude", model = "" } = JOBS[job] ?? {};
		return { chatId: `demo-${job}`, title: `TeezAI › ${title}`, agent, model };
	}

	/** The job whose chat an agent runs in: its own, or that of whoever started it. */
	#hostOf(job: number): number | null {
		const under = JOBS[job]?.under;
		return under !== undefined && under < this.#count ? under : null;
	}

	#useId = (job: number): string => `demo-${this.#round}-${job}`;
	#idOf = (job: number): string => (this.#hostOf(job) === null ? chatRootId(this.#chat(job).chatId) : `tool:${this.#useId(job)}`);
	#isRunning = (job: number): boolean => this.tree.nodes[this.#idOf(job)]?.status === "running";

	#tool([name, input]: readonly [string, Readonly<Record<string, string>>], parentToolUseId: string | null = null): UiEvent {
		this.#steps += 1;
		return { kind: "tool-start", sessionId: "demo", toolUseId: `demo-step-${this.#steps}`, name, input, parentToolUseId };
	}
	#steps = 0;

	#apply(job: number, event: UiEvent): void {
		this.tree = applyChatEvent(this.tree, this.#chat(this.#hostOf(job) ?? job), event, this.#now());
	}

	#start(job: number): void {
		const spec = JOBS[job];
		if (!spec || job >= this.#count) return;
		const host = this.#hostOf(job);
		if (host !== null && !this.#isRunning(host)) {
			// Whoever would start it is not there yet, or is done: a moment later, or not at all.
			if (!this.#started.has(host)) this.#later(400, job, () => this.#start(job));
			else this.#started.add(job);
			this.#checkAllIn();
			return;
		}
		this.#started.add(job);
		if (host === null) this.#apply(job, { kind: "text-delta", sessionId: "demo", text: "Starting." });
		else this.#apply(job, { kind: "tool-start", sessionId: "demo", toolUseId: this.#useId(job), name: "Agent", input: { description: spec.title, model: spec.model }, parentToolUseId: null });
		this.#plan(job, spec);
	}

	#plan(job: number, spec: Job): void {
		let at = 2600 + this.#random() * 1200;
		spec.steps.forEach((step, index) => {
			this.#later(at, job, () => this.#step(job, step));
			if (spec.asks && index === 1) {
				this.#later(at + 900, job, () => this.#ask(job, true));
				this.#later(at + 900 + ASK_MS, job, () => this.#ask(job, false));
				at += 900 + ASK_MS;
			}
			at += STEP_MS + this.#random() * STEP_VARIES_MS;
		});
		if (spec.stumbles && !this.#stumbled.has(job)) {
			this.#stumbled.add(job);
			this.#later(at * 0.6, job, () => {
				this.#finish(job, "failed");
				this.#later(4200, job, () => this.#start(job));
			});
			return;
		}
		this.#later(at + 600, job, () => this.#finish(job, "done"));
	}

	#step(job: number, step: Step): void {
		if (!this.#isRunning(job)) return;
		const parent = this.#hostOf(job) === null ? null : this.#useId(job);
		if (typeof step === "string") this.#apply(job, { kind: "subagent-text", sessionId: "demo", parentToolUseId: this.#useId(job), text: step });
		else this.#apply(job, this.#tool(step, parent));
	}

	#ask(job: number, asks: boolean): void {
		const next = new Set(this.asking);
		if (asks) next.add(this.#idOf(job));
		else next.delete(this.#idOf(job));
		this.asking = next;
	}

	#finish(job: number, how: "done" | "failed" | "cancelled"): void {
		const id = this.#idOf(job);
		const own = this.#hostOf(job) === null;
		this.#cues = this.#cues.filter((cue) => cue.job !== job);
		if (this.asking.has(id)) this.#ask(job, false);
		if (!own) this.#apply(job, { kind: "tool-end", sessionId: "demo", toolUseId: this.#useId(job), isError: how !== "done", content: "", parentToolUseId: null });
		else if (how === "done") this.#apply(job, { kind: "turn-end", sessionId: "demo", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null });
		else if (how === "failed") this.#apply(job, { kind: "run-error", sessionId: "demo", reason: "demo", message: "It did not work out." });
		else this.#apply(job, { kind: "turn-cancelled", sessionId: "demo", durationMs: 1 });
		// Its own agents went with it.
		this.#cues = this.#cues.filter((cue) => cue.job === null || this.#hostOf(cue.job) !== job || !this.#started.has(cue.job));
		this.#later(0, null, () => this.#checkAllIn());
	}

	#remove(job: number): void {
		const { chatId } = this.#chat(job);
		const ids = new Set([chatRootId(chatId), `tool:${this.#useId(job)}`]);
		this.#cues = this.#cues.filter((cue) => cue.job !== job);
		this.#started.delete(job);
		const ended = endChat(this.tree, chatId, this.#now());
		const nodes = Object.fromEntries(Object.entries(ended.nodes).filter(([id, node]) => !ids.has(id) && !ids.has(node.parentId ?? "")));
		this.tree = { nodes, order: ended.order.filter((id) => nodes[id] !== undefined) };
		this.asking = new Set([...this.asking].filter((id) => !ids.has(id)));
	}

	#anyRunning(): number | null {
		const running = [...this.#started].filter((job) => this.#isRunning(job));
		return running[Math.floor(Math.random() * running.length)] ?? null;
	}

	/** Once everyone is done the orchestrator puts the results together, answers, rests, and starts over. */
	#checkAllIn(): void {
		if (this.#isComposing || this.#started.size < this.#count || [...this.#started].some((job) => this.#isRunning(job)) || this.#cues.some((cue) => cue.job !== null)) return;
		this.#isComposing = true;
		this.#later(COMPOSE_MS * 0.6, null, () => this.#lead(this.#tool(["Write", { file_path: "docs/release-1.3.md" }])));
		this.#later(COMPOSE_MS, null, () => this.#lead({ kind: "turn-end", sessionId: "demo", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null }));
		this.#later(COMPOSE_MS + REST_MS, null, () => this.restart());
	}

	/** Someone joined while the answer was being written, or after: the orchestrator goes on. */
	#recall(): void {
		this.#isComposing = false;
		this.#cues = this.#cues.filter((cue) => cue.job !== null);
		this.#lead({ kind: "text-delta", sessionId: "demo", text: "One more thing." });
	}
}
