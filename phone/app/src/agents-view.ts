import type { Run, RunStatus } from "../../../runner/src/types.ts";
import type { MirrorAgentNode, MirrorAgents } from "../../../src/shared/mirror.ts";
import { ago, duration } from "./format.ts";
import { STATUS_LABEL } from "./runs-view.ts";

/**
 * The Agents tab as rows: the PC's agent tree (each chat that worked, its
 * subagents and Antigravity runs, from `GET /api/mirror/agents`) and the
 * server's automation runs (`GET /api/runs`, what the Runs tab showed), each
 * a root, newest first, every root followed by what runs under it. Pure, so
 * the screen only draws.
 */

export type AgentTone = "live" | "warn" | "ok" | "bad" | "idle";
export type AgentFilter = "all" | "needs-you";

export type AgentRow = {
	readonly key: string;
	readonly depth: number;
	readonly title: string;
	/** Model, agent kind, or the run's trigger. */
	readonly detail: string;
	readonly tone: AgentTone;
	readonly status: string;
	/** "4m" running, "took 4m" finished, plus when it started for a run. */
	readonly time: string;
	/** The latest step, one line ("" when there is none). */
	readonly current: string;
	/** Tap opens this PC chat; null for a run. */
	readonly chatId: string | null;
	/** Tap opens this run's log; null for a PC node. */
	readonly runId: string | null;
	readonly waiting: boolean;
};

const KIND: Readonly<Record<MirrorAgentNode["kind"], string>> = { chat: "Chat", subagent: "Subagent", antigravity: "Antigravity", automation: "Automation" };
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
	const seconds = ((endedAt ?? now) - startedAt) / 1000;
	return endedAt === null ? duration(seconds) : `took ${duration(seconds)}`;
}

type Group = { readonly startedAt: number; readonly waiting: boolean; readonly rows: AgentRow[] };

function pcGroups(nodes: readonly MirrorAgentNode[], now: number): Group[] {
	const groups: Group[] = [];
	let group: { startedAt: number; waiting: boolean; rows: AgentRow[] } | null = null;
	for (const node of nodes) {
		if (node.depth === 0 || !group) {
			group = { startedAt: node.startedAt, waiting: node.waiting, rows: [] };
			groups.push(group);
		}
		group.rows.push({
			key: node.id,
			depth: node.depth,
			title: node.title || KIND[node.kind],
			detail: [node.depth === 0 ? "PC" : KIND[node.kind], node.model].filter(Boolean).join(" · "),
			tone: nodeTone(node.status, node.waiting),
			status: node.waiting ? "Needs you" : NODE_STATUS[node.status],
			time: elapsed(node.startedAt, node.endedAt, now),
			current: node.current,
			chatId: node.chatId,
			runId: null,
			waiting: node.waiting,
		});
	}
	return groups;
}

function runGroup(run: Run, now: number): Group {
	return {
		startedAt: run.startedAt,
		waiting: false,
		rows: [
			{
				key: `run:${run.id}`,
				depth: 0,
				title: run.jobName,
				detail: `Automation · ${run.trigger}`,
				tone: runTone(run.status),
				status: STATUS_LABEL[run.status],
				time: `${ago(run.startedAt, now)} · ${elapsed(run.startedAt, run.endedAt, now)}`,
				current: run.status === "running" ? "" : (run.error || run.result).replace(/\s+/g, " ").trim().slice(0, 140),
				chatId: null,
				runId: run.id,
				waiting: false,
			},
		],
	};
}

/** Every row to draw, newest root first; "Needs you" keeps only the chats waiting on an answer. */
export function agentRows(agents: MirrorAgents | null, runs: readonly Run[], filter: AgentFilter, now: number): AgentRow[] {
	const groups = [...pcGroups(agents?.nodes ?? [], now), ...runs.map((run) => runGroup(run, now))]
		.filter((group) => filter === "all" || group.waiting)
		.sort((a, b) => b.startedAt - a.startedAt);
	return groups.flatMap((group) => group.rows);
}

/** How many PC chats wait on the user, for the filter's label. */
export function needsYou(agents: MirrorAgents | null): number {
	return (agents?.nodes ?? []).filter((node) => node.depth === 0 && node.waiting).length;
}
