import type { AgentNode, AgentStep } from "../tree.ts";
import type { Member } from "./members.ts";

/**
 * What happened between two looks at the agent tree. Everything that moves on
 * the live map starts from one of these events, and they are read off the tree
 * alone: what the tree does not know is not shown.
 */

/** What travels between two agents: a task, or what came of it. */
export type Parcel = "instruction" | "text" | "picture" | "failure";

export type WorldEvent =
	/** Someone enters the stage. */
	| { readonly type: "agent.spawned"; readonly id: string }
	| { readonly type: "agent.assigned"; readonly id: string; readonly by: string }
	/** It works: for the first time, or again after it had finished. */
	| { readonly type: "agent.started"; readonly id: string }
	/** New steps in its log, merged into one: how many tools it used, and whether it said something. */
	| { readonly type: "agent.progress"; readonly id: string; readonly tools: number; readonly says: boolean }
	| { readonly type: "agent.message_sent"; readonly from: string; readonly to: string; readonly parcel: Parcel }
	/** The other end of `message_sent`. The stage raises it when the parcel lands, so the reaction comes after the flight. */
	| { readonly type: "agent.message_received"; readonly id: string; readonly from: string; readonly parcel: Parcel }
	| { readonly type: "agent.completed"; readonly id: string }
	| { readonly type: "agent.failed"; readonly id: string }
	/** Stopped before it was done: neither a result nor a failure, so nothing is sent back. */
	| { readonly type: "agent.cancelled"; readonly id: string }
	| { readonly type: "agent.removed"; readonly id: string }
	/** The chat has every result and works on: it is putting them together. */
	| { readonly type: "orchestrator.synthesizing"; readonly id: string; readonly from: readonly string[] }
	/** The chat finished its answer, with all its agents done. */
	| { readonly type: "workflow.completed"; readonly id: string };

const SAYS = "says: ";
/** The tree writes one of these into the parent's log for every agent it starts; the new agent itself shows that. */
const DELEGATION = /^(?:Agent|Task|invoke_subagent|Antigravity|Codex): /;
/** A step that wrote an image file, or made one. Shell commands are left out: their text does not say what came of them. */
const MADE_PICTURE = /^(?:(?:Write|Edit|MultiEdit|write_to_file|replace_file_content): .*\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)$|generate_image\b)/i;
/** A chat that starts a turn this soon after a result came in is working with that result. */
const PICKS_UP_WITHIN_MS = 10_000;

export const isSaying = (step: AgentStep): boolean => step.text.startsWith(SAYS);
export const isDelegation = (step: AgentStep): boolean => DELEGATION.test(step.text);

/** The steps of the run the agent is in now (or was in last); a chat's log goes on from turn to turn. */
const stepsOfRun = (node: AgentNode): readonly AgentStep[] => node.steps.filter((step) => step.at >= node.startedAt);

function resultOf(node: AgentNode): Parcel {
	if (node.status === "failed") return "failure";
	return stepsOfRun(node).some((step) => MADE_PICTURE.test(step.text)) ? "picture" : "text";
}

/**
 * The events that lead from one look to the next. `known` says whether the
 * tree already had an agent at the last look, even if it was not on the stage:
 * one that comes back into view was not started just now.
 */
export function eventsBetween(before: readonly Member[], after: readonly Member[], known: (id: string) => boolean): readonly WorldEvent[] {
	const events: WorldEvent[] = [];
	const was = new Map(before.map((member) => [member.id, member]));
	const is = new Set(after.map((member) => member.id));
	for (const { id } of before) if (!is.has(id)) events.push({ type: "agent.removed", id });
	for (const member of after) {
		const old = was.get(member.id);
		if (!old) events.push({ type: "agent.spawned", id: member.id });
		if (!old && known(member.id)) continue;
		if (!old && member.parentId) {
			events.push({ type: "agent.assigned", id: member.id, by: member.parentId });
			events.push({ type: "agent.message_sent", from: member.parentId, to: member.id, parcel: "instruction" });
		}
		events.push(...eventsOfRun(old?.node, member));
	}
	for (const root of after) if (root.leads) events.push(...eventsOfTeam(root, before, after));
	return events;
}

function eventsOfRun(old: AgentNode | undefined, { id, node, parentId }: Member): readonly WorldEvent[] {
	const events: WorldEvent[] = [];
	const restarted = old === undefined || old.startedAt !== node.startedAt;
	const ended = node.status !== "running" && (restarted || old.status === "running");
	if (restarted || (old.status !== "running" && node.status === "running")) events.push({ type: "agent.started", id });

	const seen = old?.steps.at(-1)?.seq ?? -1;
	const fresh = node.steps.filter((step) => step.seq > seen);
	const says = fresh.some(isSaying);
	const tools = fresh.filter((step) => !isSaying(step) && !isDelegation(step) && !/^Sleep(?:$|:)/.test(step.text)).length;
	if (tools > 0 || says) events.push({ type: "agent.progress", id, tools, says });

	if (!ended) return events;
	if (node.status === "cancelled") return [...events, { type: "agent.cancelled", id }];
	events.push({ type: node.status === "failed" ? "agent.failed" : "agent.completed", id });
	if (parentId) events.push({ type: "agent.message_sent", from: id, to: parentId, parcel: resultOf(node) });
	return events;
}

function eventsOfTeam(root: Member, before: readonly Member[], after: readonly Member[]): readonly WorldEvent[] {
	const events: WorldEvent[] = [];
	const from = resultsInHand(root, after);
	const old = before.find((member) => member.id === root.id);
	if (from.length > 0 && !(old && resultsInHand(old, before).length > 0)) events.push({ type: "orchestrator.synthesizing", id: root.id, from });

	const team = after.filter((member) => member.id !== root.id);
	const tookPart = team.some((member) => member.node.endedAt !== null && member.node.endedAt >= root.node.startedAt - PICKS_UP_WITHIN_MS);
	const finished = root.node.status === "done" && old !== undefined && (old.node.status === "running" || old.node.startedAt !== root.node.startedAt);
	if (finished && tookPart && team.every((member) => member.node.status !== "running")) events.push({ type: "workflow.completed", id: root.id });
	return events;
}

/** The agents whose results a chat is working with now: none while it is quiet itself or while any of them still works. */
function resultsInHand(root: Member, members: readonly Member[]): readonly string[] {
	if (root.node.status !== "running") return [];
	const team = members.filter((member) => member.id !== root.id);
	if (team.some((member) => member.node.status === "running")) return [];
	const isFresh = (at: number | null): boolean => at !== null && at >= root.node.startedAt - PICKS_UP_WITHIN_MS;
	return team.filter((member) => member.parentId === root.id && member.node.status === "done" && isFresh(member.node.endedAt)).map((member) => member.id);
}
