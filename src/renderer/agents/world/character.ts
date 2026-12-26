import type { Pose } from "./cast.ts";
import { isDelegation, isSaying } from "./events.ts";
import type { Member } from "./members.ts";

/**
 * The state machine behind each character. What the tree says about an agent
 * is its resting state and is taken over at once; a gesture (catching a task,
 * cheering) only covers it for a moment and then gives way. So however the
 * gestures are cut short, everyone ends up showing the truth.
 */

export const STATES = [
	"spawning",
	"idle",
	"sleeping",
	"listening",
	"thinking",
	"working",
	"sending",
	"receiving",
	"completed",
	"waiting",
	"error",
	"despawning",
] as const;
export type CharacterState = (typeof STATES)[number];

/** The states that last until the tree says otherwise. */
export type RestState = "idle" | "sleeping" | "thinking" | "working" | "waiting" | "error";

export type Machine = {
	readonly rest: RestState;
	/** What covers the resting state for now. */
	readonly gesture: { readonly state: CharacterState; readonly from: number; readonly until: number } | null;
};

/** How much a gesture matters: one that is running is only cut short by one that matters as much. */
const WEIGHT: Readonly<Record<CharacterState, number>> = {
	idle: 0,
	sleeping: 0,
	thinking: 0,
	working: 0,
	waiting: 0,
	listening: 1,
	completed: 2,
	receiving: 3,
	sending: 3,
	error: 3,
	spawning: 4,
	despawning: 5,
};

/** Steps older than this say little about what a chat with working agents does itself. */
const QUIET_AFTER_MS = 10_000;

export const machineAt = (rest: RestState): Machine => ({ rest, gesture: null });

export function stateOf(machine: Machine, now: number): CharacterState {
	return machine.gesture && now < machine.gesture.until ? machine.gesture.state : machine.rest;
}

/** Covers the resting state for `ms`, unless something weightier is going on. */
export function gesture(machine: Machine, state: CharacterState, now: number, ms: number): Machine {
	const current = stateOf(machine, now);
	if (current !== state && WEIGHT[state] < WEIGHT[current]) return machine;
	return { rest: machine.rest, gesture: { state, from: now, until: now + ms } };
}

/** The tree says something new. A gesture under way is finished first; it is short. */
export function rest(machine: Machine, state: RestState): Machine {
	return machine.rest === state ? machine : { ...machine, rest: state };
}

/** Drops whatever covers the truth: the stage was out of sight, or movement is not wanted. */
export const settled = (machine: Machine): Machine => (machine.gesture && machine.gesture.state !== "despawning" ? machineAt(machine.rest) : machine);

/** Whether its log says a chat is only waiting for the agents it started. */
function waitsForTeam({ id, node }: Member, members: readonly Member[], at: number): boolean {
	if (!members.some((other) => other.id !== id && other.parentId === id && other.node.status === "running")) return false;
	const last = node.steps.at(-1);
	return node.status !== "running" || last === undefined || isDelegation(last) || at - last.at > QUIET_AFTER_MS;
}

/** What an agent is doing as far as the tree knows. `asks`: it can't go on until the user answers it. */
export function restOf(member: Member, members: readonly Member[], asks: boolean, at: number): RestState {
	const { node } = member;
	if (node.status === "failed") return "error";
	if (node.status === "cancelled") return "idle";
	if (asks && node.status === "running") return "waiting";
	const tools = Object.values(node.activeTools ?? {});
	if (node.status === "running" && tools.length) return tools.every(name => name === "Sleep") ? "sleeping" : "working";
	if (waitsForTeam(member, members, at)) return "waiting";
	if (node.status !== "running") return "idle";
	const last = node.steps.at(-1);
	// Between its steps, before the first one and while it writes, all there is to see is that it thinks.
	return node.activeTools !== undefined || last === undefined || last.at < node.startedAt || isSaying(last) ? "thinking" : "working";
}

/** The drawing that goes with a state; `rest` is for those with nothing left to do. */
export const POSE_OF: Readonly<Record<CharacterState, Pose>> = {
	spawning: "idle",
	idle: "idle",
	sleeping: "rest",
	listening: "idle",
	thinking: "think",
	working: "work",
	sending: "send",
	receiving: "idle",
	completed: "cheer",
	waiting: "idle",
	error: "worry",
	despawning: "idle",
};
