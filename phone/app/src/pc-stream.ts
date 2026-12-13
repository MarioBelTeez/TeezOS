import { foldMirror, type MirrorListItem, type MirrorSnapshot } from "../../../src/shared/mirror.ts";
import { parseQuestionInput, type NormalizedQuestion } from "../../../src/shared/questions.ts";
import type { ChatView } from "../../../src/renderer/chat/reduce.ts";
import type { PhoneMirrorEvent } from "../../server/src/mirror/hub.ts";

/**
 * A PC chat on the phone (Phone mirror). The server's stream
 * (`GET /api/mirror/chats/:id/events`) carries the PC's events plus three
 * signals of its own: the PC resynced, the chat closed, the PC dropped. As
 * with phone chats, the screen opens the stream, reads the chat, then folds
 * what follows; the end of a turn and every signal ask for a fresh copy.
 */

export type PcList = { readonly connected: boolean; readonly chats: readonly MirrorListItem[] };
export type PcChat = MirrorSnapshot & { readonly connected: boolean };

export function parsePcEvent(raw: string): PhoneMirrorEvent | null {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
		return typeof (parsed as { kind?: unknown }).kind === "string" ? (parsed as PhoneMirrorEvent) : null;
	} catch {
		return null;
	}
}

/** Folds an event in; the hub's own signals change nothing here (they ask for a re-read instead). */
export function foldPc(view: ChatView, event: PhoneMirrorEvent): ChatView {
	if (event.kind === "mirror-sync" || event.kind === "mirror-closed" || event.kind === "mirror-offline") return view;
	return foldMirror(view, event);
}

/** Events after which the screen reads the chat again. */
export function settlesPc(event: PhoneMirrorEvent): boolean {
	return (
		event.kind === "turn-end" ||
		event.kind === "turn-cancelled" ||
		event.kind === "run-error" ||
		event.kind === "mirror-sync" ||
		event.kind === "mirror-closed" ||
		event.kind === "mirror-offline"
	);
}

const QUESTION_TOOLS = new Set(["AskUserQuestion", "ask_question"]);

/** The questions an approval card asks, when it is a question rather than a tool to allow. */
export function questionsOf(toolName: string, input: Readonly<Record<string, unknown>>): readonly NormalizedQuestion[] {
	return QUESTION_TOOLS.has(toolName) ? parseQuestionInput(input) : [];
}

/** What the agent receives for answered questions: its own input with `answers` added, as the desktop sends it. */
export function answerInput(input: Readonly<Record<string, unknown>>, answers: Readonly<Record<string, string>>): Record<string, unknown> {
	return { ...input, answers: { ...answers } };
}

/** Answers sent as the next message, for an agent that cannot wait for them (headless Antigravity); same text as the desktop sends. */
export function answersMessage(answers: Readonly<Record<string, string>>): string {
	return Object.entries(answers)
		.map(([question, answer]) => `${question}\n→ ${answer}`)
		.join("\n\n");
}

/** "TeezMind · Claude · opus", for a chat's row and header. */
export function pcSubtitle(chat: Pick<MirrorSnapshot, "workspace" | "agent" | "model">): string {
	const agent = chat.agent === "claude" ? "Claude" : chat.agent === "agy" ? "Antigravity" : "Codex";
	return [chat.workspace, agent, chat.model].filter(Boolean).join(" · ");
}
