/**
 * agy's stream-json reports `ask_question` as a nameless "unknown" step, with
 * neither the questions nor the options. Its conversation log has both, so the
 * question card is drawn from there.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export type AgyQuestion = { readonly input: Record<string, unknown>; readonly answer: string };

type Entry = { readonly step_index?: unknown; readonly type?: unknown; readonly content?: unknown; readonly tool_calls?: unknown };

function entries(log: string): Entry[] {
	return log.split("\n").flatMap((line) => {
		try {
			const value: unknown = JSON.parse(line);
			return typeof value === "object" && value !== null ? [value as Entry] : [];
		} catch {
			return [];
		}
	});
}

/** The question behind step `stepIndex`, or null when that step is some other thing. */
export function findQuestion(log: string, stepIndex: number): AgyQuestion | null {
	const all = entries(log);
	const planner = all.findLast((e) => e.type === "PLANNER_RESPONSE" && typeof e.step_index === "number" && e.step_index < stepIndex);
	if (!planner || !Array.isArray(planner.tool_calls)) return null;
	// The steps after a response are its tool calls, in order.
	const call = planner.tool_calls[stepIndex - (planner.step_index as number) - 1] as { name?: unknown; args?: { questions?: unknown } } | undefined;
	if (call?.name !== "ask_question") return null;
	let questions = call.args?.questions;
	if (typeof questions === "string") {
		try {
			questions = JSON.parse(questions);
		} catch {
			return null;
		}
	}
	if (!Array.isArray(questions)) return null;
	const reply = all.find((e) => e.step_index === stepIndex)?.content;
	return { input: { questions }, answer: typeof reply === "string" ? reply : "" };
}

export function readAgyQuestion(conversationId: string, stepIndex: number, home = homedir()): AgyQuestion | null {
	if (!/^[\w-]+$/.test(conversationId)) return null;
	try {
		const file = path.join(home, ".gemini", "antigravity-cli", "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
		return findQuestion(readFileSync(file, "utf8"), stepIndex);
	} catch {
		return null;
	}
}
