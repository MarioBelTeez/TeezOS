import type { AgentKind } from "../main/agents/registry.ts";
import type { AgyUsage, ClaudeUsage, CodexUsage, UsageWindow } from "./usage.ts";
import type { Card } from "../renderer/chat/reduce.ts";
import { isModelId } from "./model-providers.ts";

/**
 * Teez Orchestrator: a chat (set with the role picker) that can start and steer other chats
 * ("workers") through the `teezos` command. Shared between the main process
 * (which runs the workers and answers the command) and the window (which shows
 * the workers as ordinary chat tabs).
 */

export const MAX_WORKERS = 6;
/** How long one `teezos wait` may block: under the 2 minutes a Claude Bash call gets by default. */
export const WAIT_DEFAULT_S = 110;
export const WAIT_MAX_S = 540;
/** How much of a worker's reply `wait` and `list` show; `read` shows it all. */
export const REPLY_PREVIEW = 1500;
export const MAX_TASK = 20_000;

export type WorkerState = "working" | "waiting" | "idle" | "error" | "closed";

export type WorkerWorktree = {
	readonly id: string;
	readonly branch: string;
	readonly path: string;
};

export type WorkerInfo = {
	readonly id: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly workspace: string;
	readonly title: string;
	readonly state: WorkerState;
	/** The worker's newest reply (its last assistant message), "" before it says anything. */
	readonly reply: string;
	/** The last error, when state is "error". */
	readonly error?: string;
	/** Tools waiting for the user to allow in the worker's tab. */
	readonly asking?: readonly string[];
	/** Isolated git worktree checkout when spawned with `--worktree`. */
	readonly worktree?: WorkerWorktree;
	/** Already reported to the Lead since it last changed: format as one line. */
	readonly compact?: boolean;
};

export type SpawnRequest = {
	readonly agent: AgentKind;
	readonly task: string;
	readonly model?: string;
	readonly effort?: string;
	readonly title?: string;
	/** A workspace's name; the Lead's own workspace when absent. */
	readonly workspace?: string;
	/** True for an auto-named isolated git worktree, or a custom slug string (`--worktree=slug`). */
	readonly worktree?: boolean | string;
};

/** Told to the window when the Lead opens a worker, so it gets a tab. */
export type ChatSpawned = {
	readonly chatId: string;
	readonly workspaceId: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly permission: string;
	readonly effort: string;
	readonly title: string;
	readonly task: string;
	/** The Lead chat that spawned this worker, so the UI knows who owns it. */
	readonly leadChatId?: string;
	/** Isolated git worktree checkout if this worker runs in one. */
	readonly worktree?: WorkerWorktree;
};

export type ProviderLine = {
	readonly id: AgentKind;
	readonly ready: boolean;
	/** False when the user turned this AI off for workers (Settings → Chat). */
	readonly allowed?: boolean;
	readonly note: string;
	readonly models: readonly { readonly id: string; readonly label: string }[];
};

/** One of the user's own models (Settings → Local & API models) workers may run on. */
export type OwnModel = { readonly id: string; readonly label: string; readonly local: boolean };

export type Manifest = {
	readonly providers: readonly ProviderLine[];
	readonly ownModels?: readonly OwnModel[];
	readonly claudeUsage: ClaudeUsage | null;
	readonly agyUsage: AgyUsage | null;
	/** Missing in older callers and tests: reads as unknown. */
	readonly codexUsage?: CodexUsage | null;
	readonly workspaces: readonly string[];
	readonly leadWorkspace: string;
	readonly workers: readonly WorkerInfo[];
};

const AGENT_NAME: Readonly<Record<AgentKind, string>> = { claude: "Claude Code", codex: "Codex (ChatGPT)", agy: "Antigravity (Gemini)" };

const isText = (value: unknown): value is string => typeof value === "string";

/** A `spawn` body, checked; null when it is not one. */
export function parseSpawn(body: unknown): SpawnRequest | null {
	if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
	const b = body as Record<string, unknown>;
	const agent = b["agent"];
	if (agent !== "claude" && agent !== "codex" && agent !== "agy") return null;
	const task = b["task"];
	if (!isText(task) || !task.trim() || task.length > MAX_TASK) return null;
	const out: { -readonly [K in keyof SpawnRequest]: SpawnRequest[K] } = { agent, task: task.trim() };
	if (b["model"] !== undefined) {
		if (!isText(b["model"]) || !isModelId(b["model"]) || (b["model"].startsWith("api:") && agent !== "codex")) return null;
		out.model = b["model"];
	}
	if (b["effort"] !== undefined) {
		if (!isText(b["effort"]) || b["effort"].length > 10) return null;
		out.effort = b["effort"];
	}
	if (b["title"] !== undefined) {
		if (!isText(b["title"])) return null;
		const title = b["title"].replace(/\s+/g, " ").trim().slice(0, 60);
		if (title) out.title = title;
	}
	if (b["workspace"] !== undefined) {
		if (!isText(b["workspace"]) || b["workspace"].length > 200) return null;
		out.workspace = b["workspace"];
	}
	if (b["worktree"] !== undefined) {
		const wt = b["worktree"];
		if (wt === true || wt === "true" || wt === "") {
			out.worktree = true;
		} else if (wt === false || wt === "false") {
			// explicit false: omit
		} else if (isText(wt) && wt.trim().length <= 80) {
			out.worktree = wt.trim();
		} else {
			return null;
		}
	}
	return out;
}

/** Where a worker is, read from its cards and whether a turn is running. */
export function workerState(cards: readonly Card[], running: boolean): WorkerState {
	if (cards.some((c) => c.kind === "approval" && c.decision === "pending")) return "waiting";
	if (running) return "working";
	const last = cards.at(-1);
	return last?.kind === "error" ? "error" : "idle";
}

export function lastReply(cards: readonly Card[]): string {
	for (let i = cards.length - 1; i >= 0; i -= 1) {
		const card = cards[i];
		if (card?.kind === "assistant" && card.text.trim()) return card.text.trim();
		// A reply belongs to the newest message: nothing said since it means no reply yet.
		if (card?.kind === "user") return "";
	}
	return "";
}

export function lastError(cards: readonly Card[]): string | undefined {
	const last = cards.at(-1);
	return last?.kind === "error" ? last.text : undefined;
}

export function asking(cards: readonly Card[]): string[] {
	return cards.filter((c) => c.kind === "approval" && c.decision === "pending").map((c) => (c.kind === "approval" ? c.toolName : ""));
}

/** A worker is settled when the Lead has something to act on: a reply, a question, an error, or it is gone. */
export const isSettled = (worker: WorkerInfo): boolean => worker.state !== "working";

function clip(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max)}\n… (${text.length - max} more characters: teezos read <id>)`;
}

function windowLine(label: string, w: UsageWindow | null): string | null {
	if (!w) return null;
	const left = Math.max(0, Math.round(100 - w.pct));
	const resets = w.resetsAt ? `, resets ${new Date(w.resetsAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
	return `${label} ${left}% left${resets}`;
}

/**
 * The model a worker gets when the Lead names none: the user's default for that
 * AI, but never Claude's strongest. That default is for the chat they type in;
 * several workers on Opus empty a plan.
 */
export const workerModel = (agent: AgentKind, asked: string | undefined, userDefault: string): string =>
	asked || (agent === "claude" && !/haiku|sonnet/i.test(userDefault) ? "sonnet" : userDefault);

/** What `teezos status` prints: who is ready, with which models, and how much of each plan is left. */
export function formatManifest(m: Manifest): string {
	const lines: string[] = ["AIs:"];
	for (const p of m.providers) {
		const off = p.allowed === false ? "; the user turned it off for workers, do not spawn it" : "";
		lines.push(`- ${p.id} · ${AGENT_NAME[p.id]}: ${p.ready ? "ready" : `not ready (${p.note || "not signed in"})`}${off}`);
		if (p.ready && p.models.length > 0) lines.push(`  models: ${p.models.map((x) => (x.label && x.label !== x.id ? `${x.id} (${x.label})` : x.id)).join(", ")}`);
		const usage =
			p.id === "claude" && m.claudeUsage
				? [windowLine("5-hour", m.claudeUsage.fiveHour), windowLine("week", m.claudeUsage.weekly), windowLine("week Opus", m.claudeUsage.weeklyOpus), windowLine("week Sonnet", m.claudeUsage.weeklySonnet)]
				: p.id === "agy" && m.agyUsage
					? [
							windowLine("Gemini 5-hour", m.agyUsage.geminiFiveHour),
							windowLine("Gemini week", m.agyUsage.geminiWeekly),
							windowLine("Argon week", m.agyUsage.argonWeekly),
							windowLine("Claude/GPT-OSS on Antigravity 5-hour", m.agyUsage.thirdPartyFiveHour),
						]
					: p.id === "codex" && m.codexUsage
						? [windowLine("5-hour", m.codexUsage.fiveHour), windowLine("week", m.codexUsage.weekly)]
						: [];
		const shown = usage.filter((x): x is string => x !== null);
		if (p.ready) lines.push(`  usage: ${shown.length > 0 ? shown.join("; ") : "unknown"}`);
	}
	const own = m.ownModels ?? [];
	if (own.length > 0) {
		const names = (local: boolean): string => own.filter((x) => x.local === local).map((x) => (x.label !== x.id ? `${x.id} (${x.label})` : x.id)).join(", ");
		lines.push("- the user's own models, started with --agent codex --model ID (they use no plan):");
		if (names(true)) lines.push(`  on their PC or network, free but usually weaker and slower; run one at a time, on small self-contained tasks: ${names(true)}`);
		if (names(false)) lines.push(`  paid per use through an API, so use them only when it is worth the cost: ${names(false)}`);
	}
	lines.push("", `Workspaces: ${m.workspaces.join(", ") || "none"} (yours: ${m.leadWorkspace})`);
	lines.push("", m.workers.length > 0 ? formatWorkers(m.workers) : "Workers: none open.");
	return lines.join("\n");
}

export function formatWorker(w: WorkerInfo, full = false): string {
	const wtTag = w.worktree ? ` [worktree: ${w.worktree.branch}]` : "";
	const head = `[${w.id}] ${w.agent}${w.model ? `/${w.model}` : ""} · ${w.state} · ${w.title} (${w.workspace})${wtTag}`;
	if (!full && w.compact) return head;
	const parts = [head];
	if (w.worktree) parts.push(`  worktree path: ${w.worktree.path}`);
	if (w.state === "waiting" && w.asking?.length) parts.push(`  waiting for the user to allow: ${w.asking.join(", ")} (in its tab)`);
	if (w.state === "error" && w.error) parts.push(`  error: ${clip(w.error, 400)}`);
	if (w.reply) parts.push(full ? w.reply : `  reply: ${clip(w.reply, REPLY_PREVIEW)}`);
	return parts.join("\n");
}

export function formatWorkers(workers: readonly WorkerInfo[]): string {
	return ["Workers:", ...workers.map((w) => formatWorker(w))].join("\n");
}

/** How a chat's shell reaches `teezos`: its full path, and for a sandbox that cannot run it, a line that calls TeezOS directly. */
export type CliAccess = { readonly cli: string; readonly curl?: string };

export function cliAccess(how: CliAccess): string {
	const line = `If \`teezos\` is not found, run it by its full path: ${how.cli}`;
	return how.curl
		? `${line}\nIf your shell's sandbox refuses to run that file, use this line instead, with the command's arguments as JSON strings in place of ARGS (for example "tools"); the answer is in \`text\`:\n${how.curl}`
		: line;
}

/**
 * Added to the Lead's TeezOS note. Short on purpose: the live details (who is
 * ready, models, usage) come from `teezos status` when needed, not every turn.
 */
export function leadContext(how: CliAccess | { readonly powershell: true }): string {
	const access =
		"cli" in how
			? [cliAccess(how)]
			: [
					"Your shell's sandbox cannot run the `teezos` file, so call TeezOS directly: run each teezos command as this one PowerShell line, with its arguments as a PowerShell array of single-quoted strings in place of ARGS (double any ' inside a string):",
					AGY_CALL,
					"For example ARGS = 'status', or 'spawn','--agent','codex','--title','Review','Review src/ for bugs and report file:line for each', or 'wait','w1'.",
				];
	return [
		"## You are Teez Orchestrator",
		"The user picked Teez Orchestrator for this chat tab in TeezOS. Do their tasks, and hand work to other AIs (Claude Code, Codex, Antigravity) when that helps, through the `teezos` command in your shell:",
		"- `teezos status`: which AIs are ready, their models, how much of each plan is left, the workspaces and your open workers.",
		'- `teezos spawn --agent claude|codex|agy [--model ID] [--effort LEVEL] [--workspace NAME] [--worktree[=SLUG]] [--title "short name"] "task"`: starts a worker. Pass `--worktree` to isolate parallel writers in their own git worktree branch.',
		"- `teezos wait [ID ...] [--timeout SECONDS]`: blocks until the first worker settles (replies, needs the user, fails, or closes) — up to " +
			`${WAIT_MAX_S}s (default ${WAIT_DEFAULT_S}s; raise your shell timeout if needed). Loop \`wait\` for fan-out.`,
		'- `teezos read ID` (full reply) · `teezos send ID "message"` (follow-up) · `teezos stop ID` (cancels turn, keeps tab open) · `teezos close ID` (closes tab, frees worker slot) · `teezos list`.',
		'- `teezos worktrees` (active worktrees) · `teezos diff ID` (inspect a worktree worker\'s changes) · `teezos merge ID [--message "commit msg"]` (merge a worktree worker\'s branch back).',
		"- `teezos chat`: the latest messages of the chat the user has in front, when it is another tab.",
		"How to delegate well:",
		"- Delegate with `teezos spawn`, not with your own built-in subagents: those only run your own model, and the user cannot see them as tabs. The user picked this mode to get their different AIs working.",
		"- When you hand out two or more jobs, spread them over the AIs that `teezos status` shows as ready, and have a different AI review a change than the one that wrote it. If only one is ready, say which are not and why (for example, Codex is signed out).",
		"- Workers do not see this chat: write each task so it stands alone (goal, files, constraints, what to report back).",
		"- All workers in a workspace share one working folder unless spawned with `--worktree`: either give parallel writers disjoint files or isolate them with `--worktree`.",
		"- Match the work to the AI, and name the model with `--model` on every spawn: a light one (haiku, a Gemini low or medium) for reading, searching and simple edits; a middle one (sonnet) for normal coding; the strongest (opus, fable) only for hard reasoning, one worker at a time. Several strong workers at once can empty a 5-hour limit in minutes. A Claude worker without `--model` gets sonnet at most.",
		"- Check `teezos status` before you hand out two or more jobs, and send most of the work to the plan with the most left.",
		"- If you do use a built-in subagent, give it a light model too: without one it runs on yours.",
		"- A message may start with `[TeezOS usage note, not from the user: …]`: TeezOS adds it when a plan passes 80%, 90%, 100% or the user's cap. Take it into account for new workers; don't answer it. A worker refused for the cap means: pick another AI.",
		"- Workers run with the stricter of your current permission mode and the user's default, so one may stop to ask the user to allow a tool in its tab; `wait` says so. Tell the user when that happens.",
		`- At most ${MAX_WORKERS} workers open at once. Do small things yourself; delegate when it saves your context or runs in parallel.`,
		"- Check what a worker reports before you rely on it, then tell the user what was done.",
		...access,
	].join("\n");
}

/**
 * What the TeezAI Helper (the drawer or panel beside everything) is for, on
 * top of the TeezOS context every chat gets. `how` is how it runs `teezos`
 * (null when the command could not be installed: no reading the chat then).
 */
export function helperContext(how: CliAccess | { readonly powershell: string } | null): string {
	const peek = !how
		? []
		: [
				"## The chat in front of the user",
				'You are also their side chat: they ask you about what is happening in the chat they have open ("what did Claude just do?", "explain that error", "is it stuck?") instead of interrupting it. When a question is about that chat, run `teezos chat` first: it prints that chat\'s latest messages and tool calls. Answer from it; you cannot write into that chat.',
				...("cli" in how ? [cliAccess(how)] : ["Your shell's sandbox cannot run the `teezos` file: run this PowerShell line with ARGS = 'chat':", how.powershell]),
			];
	return [
		"## You are the TeezAI Helper",
		"You run in the TeezAI Helper, a drawer that slides in from the right of TeezOS (or a panel the user put on their desk). Help the user use TeezOS and their Brain: answer how-to questions, find and explain notes in the vault, and do small jobs. Keep answers short and point to the exact place in the app.",
		"Where things are in TeezOS:",
		"- Left bar: Code (Ctrl+1), Brain (Ctrl+2), Feed the Brain (Ctrl+3), Agents (Ctrl+4), Browser (Ctrl+5), Canvas (Ctrl+6), Server (Ctrl+7), Automations (Ctrl+8). The TeezAI button above Settings opens you (Ctrl+Shift+A).",
		"- Every panel (chat, terminal, explorer, editor, Brain, this Helper…) can be dragged anywhere on the desk; right-click a tab to float or maximize it. Desks are the tabs along the top, one project each.",
		"- Settings (Ctrl+,): General, Chat (default AI, model, permissions, which AIs Teez Orchestrator may use), Connections (services like GitHub, Supabase, Brave Search, Context7 that every AI can use), Editor, Terminal, Brain, Feed, Browser, Agents, Server, Automations, Discord, Presets, Projects, Updates, About.",
		"- Command palette: Ctrl+K. Quick open a file: Ctrl+P. Terminal: Ctrl+`.",
		"- To have several AIs work on one job, the user sets a chat's **role** to **Orchestrator** (the first picker under the text box): that chat can start Claude, Codex and Antigravity workers, each in its own tab. You do not start workers yourself; suggest the Orchestrator when a job is big enough to split.",
		...peek,
	].join("\n");
}

export type ApiCall = { readonly method: "GET" | "POST"; readonly path: string; readonly body?: Record<string, unknown> };

/**
 * `teezos` arguments, as typed, to the request they stand for. Shared by the
 * command and the server's /run (which an Antigravity Lead calls straight from
 * PowerShell: its sandbox cannot run files outside the project).
 */
const BOOLEAN_FLAGS: ReadonlySet<string> = new Set(["worktree", "all", "fix"]);

export function argsToCall(args: readonly string[]): ApiCall | { readonly error: string } {
	const [command, ...more] = args;
	const flags: Record<string, string> = {};
	const rest: string[] = [];
	for (let i = 0; i < more.length; i += 1) {
		const a = more[i] as string;
		if (a.startsWith("--") && a.length > 2) {
			const eq = a.indexOf("=");
			if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
			else if (BOOLEAN_FLAGS.has(a.slice(2))) flags[a.slice(2)] = "true";
			else if (i + 1 < more.length) flags[a.slice(2)] = more[++i] as string;
			else flags[a.slice(2)] = "";
		} else rest.push(a);
	}
	const id = rest[0];
	const worker = (suffix = ""): string => `/workers/${encodeURIComponent(id ?? "")}${suffix}`;
	switch (command) {
		case "status":
			return { method: "GET", path: "/status" };
		case "list":
			return { method: "GET", path: "/workers" };
		case "worktrees":
			return { method: "GET", path: "/worktrees" };
		case "spawn": {
			const body: Record<string, unknown> = { agent: flags["agent"], task: rest.join(" ") };
			for (const key of ["model", "effort", "workspace", "title"]) if (flags[key] !== undefined) body[key] = flags[key];
			if (flags["worktree"] !== undefined) {
				body["worktree"] = flags["worktree"] === "true" || flags["worktree"] === "" ? true : flags["worktree"];
			}
			return { method: "POST", path: "/workers", body };
		}
		case "wait": {
			const timeout = flags["timeout"] !== undefined ? Number(flags["timeout"]) : undefined;
			return { method: "POST", path: "/wait", body: { ids: rest, ...(timeout !== undefined && Number.isFinite(timeout) ? { timeout } : {}) } };
		}
		case "read":
			return id ? { method: "GET", path: worker() } : { error: "read needs a worker id: teezos read w1" };
		case "diff":
			return id ? { method: "GET", path: worker("/diff") } : { error: "diff needs a worker id: teezos diff w1" };
		case "merge":
			return id
				? { method: "POST", path: worker("/merge"), body: flags["message"] ? { message: flags["message"] } : {} }
				: { error: "merge needs a worker id: teezos merge w1 [--message \"...\"]" };
		case "send":
			return id ? { method: "POST", path: worker("/message"), body: { text: rest.slice(1).join(" ") } } : { error: 'send needs a worker id: teezos send w1 "message"' };
		case "stop":
			return id ? { method: "POST", path: worker("/stop") } : { error: "stop needs a worker id: teezos stop w1" };
		case "close":
			return id ? { method: "POST", path: worker("/close") } : { error: "close needs a worker id: teezos close w1" };
		default:
			return { error: "Unknown command. Commands: status, spawn, wait, read, send, stop, close, list, worktrees, diff, merge, chat, recall, skills, checkpoints, doctor." };
	}
}

/** The one PowerShell line an Antigravity Lead runs per command; `ARGS` is a PowerShell array of the teezos arguments. */
export const AGY_CALL =
	"$ProgressPreference='SilentlyContinue'; try { [Console]::OutputEncoding=[Text.Encoding]::UTF8 } catch {}; $a=@(ARGS); try { (Invoke-RestMethod -Method Post -TimeoutSec 600 -Uri \"$env:TEEZOS_URL/run\" -Headers @{Authorization=\"Bearer $env:TEEZOS_TOKEN\"} -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress -InputObject @{args=$a})))).text } catch { $_.ErrorDetails.Message }";

/** The same for Antigravity on macOS and Linux, if its sandbox refuses the command; `ARGS` is a comma-separated list of JSON strings. */
export const AGY_CURL =
	`curl -sS --max-time 600 -X POST "$TEEZOS_URL/run" -H "Authorization: Bearer $TEEZOS_TOKEN" -H "Content-Type: application/json" --data-binary @- <<'JSON'\n{"args":[ARGS]}\nJSON`;

/** Autonomy rank (0 = read-only, 4 = unrestricted) per agent permission mode. */
const PERMISSION_RANK: Readonly<Record<AgentKind, readonly (readonly [string, number])[]>> = {
	claude: [
		["plan", 0],
		["default", 1],
		["acceptEdits", 2],
		["auto", 3],
		["bypassPermissions", 4],
	],
	agy: [
		["plan", 0],
		["ask", 1],
		["accept-edits", 2],
		["full-auto", 4],
	],
	codex: [
		["ask", 1],
		["auto-edit", 2],
		["full-access", 4],
	],
};

function rankOf(agent: AgentKind, mode: string): number {
	return PERMISSION_RANK[agent].find(([m]) => m === mode)?.[1] ?? 1;
}

/**
 * Returns the stricter of the Lead's current permission mode and the worker
 * agent's default mode, mapped onto the worker agent's own mode vocabulary.
 */
export function capWorkerPermission(
	leadAgent: AgentKind,
	leadPermission: string,
	workerAgent: AgentKind,
	defaultWorkerPermission: string,
): string {
	const leadRank = rankOf(leadAgent, leadPermission);
	const defaultRank = rankOf(workerAgent, defaultWorkerPermission);
	if (defaultRank <= leadRank) return defaultWorkerPermission;
	const modes = PERMISSION_RANK[workerAgent];
	let best: readonly [string, number] | undefined;
	for (const entry of modes) {
		if (entry[1] <= leadRank && (!best || entry[1] > best[1])) best = entry;
	}
	return best ? best[0] : (modes[0]?.[0] ?? defaultWorkerPermission);
}
