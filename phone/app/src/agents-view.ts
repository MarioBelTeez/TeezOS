import type { Run, RunStatus } from "../../../runner/src/types.ts";
import type { MirrorAgentNode, MirrorAgents, MirrorUsage } from "../../../src/shared/mirror.ts";
import type { UsageWindow } from "../../../src/shared/usage.ts";
import { friendlyModel } from "../../../src/shared/model-names.ts";
import { ago, duration } from "./format.ts";
import { STATUS_LABEL } from "./runs-view.ts";

/**
 * The Agents tab as rows: the PC's agent tree (from `GET /api/mirror/agents`)
 * with every Orchestrator's workers nested under it and plain chats on their
 * own, each row saying what it is and which model it runs on; then the plan
 * limits the PC knows. Automations live in the Server tab (`runRows`). Pure,
 * so the screens only draw.
 */

export type AgentTone = "live" | "warn" | "ok" | "bad" | "idle";
export type AgentFilter = "all" | "needs-you";

export type AgentRow = {
	readonly key: string;
	readonly depth: number;
	readonly title: string;
	/** What it is: "Orchestrator", "Worker", "Chat", "Subagent", "Antigravity", "Codex". */
	readonly kind: string;
	/** The model as a person reads it: "Opus 5.6", "GPT-5.5 Codex". */
	readonly model: string;
	readonly tone: AgentTone;
	readonly status: string;
	/** "4m" running, "took 4m" finished. */
	readonly time: string;
	/** The latest step, one line ("" when there is none). */
	readonly current: string;
	/** Tap opens this PC chat. */
	readonly chatId: string | null;
	readonly waiting: boolean;
};

const KIND: Readonly<Record<MirrorAgentNode["kind"], string>> = { chat: "Chat", subagent: "Subagent", antigravity: "Antigravity", codex: "Codex", automation: "Automation" };
const ROLE: Readonly<Record<NonNullable<MirrorAgentNode["role"]>, string>> = { lead: "Orchestrator", worker: "Worker", helper: "Helper" };
const NODE_STATUS: Readonly<Record<MirrorAgentNode["status"], string>> = { running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled" };

export function nodeTone(status: MirrorAgentNode["status"], waiting: boolean): AgentTone {
	if (waiting) return "warn";
	if (status === "running") return "live";
	if (status === "done") return "ok";
	if (status === "failed") return "bad";
	return "idle";
}

export function runTone(status: RunStatus): AgentTone {
	return status === "running" ? "live" : status === "ok" ? "ok" : status === "cancelled" ? "idle" : "bad";
}

/** How long it has run, or ran. */
export function elapsed(startedAt: number, endedAt: number | null, now: number): string {
	// The PC's clock may run a moment ahead of the server's.
	const seconds = Math.max(0, (endedAt ?? now) - startedAt) / 1000;
	return endedAt === null ? duration(seconds) : `took ${duration(seconds)}`;
}

/** "Orchestrator", "Worker", "Chat", "Subagent", "Antigravity", "Codex". */
export function nodeKind(node: Pick<MirrorAgentNode, "kind" | "role">): string {
	return node.kind === "chat" && node.role ? ROLE[node.role] : KIND[node.kind];
}

function row(node: MirrorAgentNode, now: number): AgentRow {
	const kind = nodeKind(node);
	return {
		key: node.id,
		depth: node.depth,
		title: node.title || kind,
		kind,
		model: friendlyModel(node.model, node.agent ?? (node.kind === "antigravity" ? "agy" : node.kind === "codex" ? "codex" : undefined)),
		tone: nodeTone(node.status, node.waiting),
		status: node.waiting ? "Needs you" : NODE_STATUS[node.status],
		time: elapsed(node.startedAt, node.endedAt !== null && node.durationMs !== undefined ? node.startedAt + node.durationMs : node.endedAt, now),
		current: node.current,
		chatId: node.chatId,
		waiting: node.waiting,
	};
}

/**
 * Every row to draw, in the server's order (newest root first, each followed
 * by its subtree, an Orchestrator's workers inside it). "Needs you" keeps the
 * trees with a chat waiting on an answer anywhere in them.
 */
export function agentRows(agents: MirrorAgents | null, filter: AgentFilter, now: number): AgentRow[] {
	const groups: AgentRow[][] = [];
	for (const node of agents?.nodes ?? []) {
		if (node.depth === 0 || groups.length === 0) groups.push([]);
		groups.at(-1)!.push(row(node, now));
	}
	return groups.filter((group) => filter === "all" || group.some((r) => r.waiting)).flat();
}

/** How many PC chats wait on the user (workers too), for the filter's label. */
export function needsYou(agents: MirrorAgents | null): number {
	return (agents?.nodes ?? []).filter((node) => node.kind === "chat" && node.waiting).length;
}

export type LimitRow = {
	readonly label: string;
	/** % used, or null: no data. */
	readonly pct: number | null;
	/** "resets in 2h 14m · 21:40"; "" when unknown. */
	readonly resets: string;
	readonly tone: "ok" | "warn" | "bad";
};

export type LimitGroup = { readonly id: string; readonly name: string; readonly rows: readonly LimitRow[] };

/** "2h 14m", "3d 4h", "14m". */
export function untilReset(resetsAt: number, now: number): string {
	return duration(Math.ceil((resetsAt - now) / 60_000) * 60);
}

/** The local clock time: "21:40" within a day, else "Thu 10:00". */
export function resetClock(resetsAt: number, now: number): string {
	const at = new Date(resetsAt);
	const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
	if (resetsAt - now < 86_400_000) return time;
	return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][at.getDay()]} ${time}`;
}

function limitRow(label: string, window: UsageWindow | null, now: number): LimitRow {
	if (!window) return { label, pct: null, resets: "", tone: "ok" };
	const pct = Math.round(window.pct);
	const resets = window.resetsAt === null ? "" : window.resetsAt <= now ? "resets now" : `resets in ${untilReset(window.resetsAt, now)} · ${resetClock(window.resetsAt, now)}`;
	return { label, pct, resets, tone: pct >= 90 ? "bad" : pct >= 75 ? "warn" : "ok" };
}

/**
 * Every AI the PC knows, each with its 5-hour window and its week (a window
 * not reported reads "no data", never hidden), then any other window it
 * reports. Empty until the PC has sent its limits once.
 */
export function limitGroups(usage: MirrorUsage | null | undefined, now: number): LimitGroup[] {
	return (usage?.providers ?? []).map((provider) => ({
		id: provider.id,
		name: provider.name,
		rows: [limitRow("5-hour", provider.fiveHour, now), limitRow("Weekly", provider.weekly, now), ...provider.extra.map((extra) => limitRow(extra.label, extra.window, now))],
	}));
}

export type RunRow = {
	readonly id: string;
	readonly title: string;
	readonly detail: string;
	readonly tone: AgentTone;
	readonly status: string;
	readonly current: string;
};

/** The server's automation runs for the Server tab, newest first: status, trigger, when, how long, and a failure's reason. */
export function runRows(runs: readonly Run[], now: number, limit = 10): RunRow[] {
	return [...runs]
		.sort((a, b) => b.startedAt - a.startedAt)
		.slice(0, limit)
		.map((run) => ({
			id: run.id,
			title: run.jobName,
			detail: `${run.trigger} · ${ago(run.startedAt, now)} · ${elapsed(run.startedAt, run.endedAt, now)}`,
			tone: runTone(run.status),
			status: STATUS_LABEL[run.status],
			current: run.status === "running" ? "" : (run.error || run.result).replace(/\s+/g, " ").trim().slice(0, 140),
		}));
}
