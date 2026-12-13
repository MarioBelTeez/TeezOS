import type { Card } from "../renderer/chat/reduce.ts";

/**
 * `teezos chat`: the chat the user has in front of them, as text the TeezAI
 * Helper can read when asked about it ("what did Claude just do?", "explain
 * that error"). Newest messages kept; long ones cut; tool calls one line each.
 * Pure, so it is tested without a window.
 */

export type PeekChat = {
	readonly title: string;
	readonly agent: string;
	readonly model: string;
	readonly workspace: string;
	readonly running: boolean;
	readonly cards: readonly Card[];
};

/** At most this much text goes back, newest messages first to be kept. */
export const PEEK_MAX_CHARS = 24_000;
const USER_MAX = 2_000;
const REPLY_MAX = 4_000;
const TOOL_MAX = 160;

const cut = (text: string, max: number): string => {
	const clean = text.trim();
	return clean.length <= max ? clean : `${clean.slice(0, max)}… [cut]`;
};

const oneLine = (text: string, max: number): string => cut(text.replace(/\s+/g, " "), max);

function toolLine(input: Readonly<Record<string, unknown>>): string {
	for (const key of ["command", "file_path", "path", "pattern", "query", "url", "description", "prompt"]) {
		const value = input[key];
		if (typeof value === "string" && value.trim()) return oneLine(value, TOOL_MAX);
	}
	return "";
}

function cardText(card: Card, agent: string): string | null {
	switch (card.kind) {
		case "user":
			return `User: ${cut(card.text, USER_MAX)}${card.images?.length ? ` [+${card.images.length} image(s)]` : ""}`;
		case "assistant":
			return card.text.trim() ? `${agent}: ${cut(card.text, REPLY_MAX)}` : null;
		case "tool": {
			const what = toolLine(card.input);
			const failed = card.status === "failed" ? ` — failed: ${oneLine(card.result, TOOL_MAX)}` : card.status === "running" ? " (running)" : "";
			return `  [${card.name}${what ? `: ${what}` : ""}]${failed}`;
		}
		case "approval":
			return card.decision === "pending" ? `  [waiting for the user to allow ${card.toolName}]` : null;
		case "error":
			return `Error: ${oneLine(card.text, 600)}`;
		case "cancelled":
			return "  [stopped by the user]";
		default:
			return null;
	}
}

export function formatPeek(chat: PeekChat | null): string {
	if (!chat) return "No chat is open in front of the user right now (the chat panel is empty, or only you are open).";
	const head = `Chat «${chat.title}» with ${chat.agent}${chat.model ? ` (${chat.model})` : ""} in ${chat.workspace} — ${chat.running ? "working right now" : "idle"}.`;
	const lines: string[] = [];
	let size = head.length;
	let dropped = false;
	for (let i = chat.cards.length - 1; i >= 0; i -= 1) {
		const line = cardText(chat.cards[i] as Card, chat.agent);
		if (!line) continue;
		if (size + line.length + 1 > PEEK_MAX_CHARS) {
			dropped = true;
			break;
		}
		lines.unshift(line);
		size += line.length + 1;
	}
	if (lines.length === 0) return `${head}\nNothing has been said in it yet.`;
	return [head, ...(dropped ? ["[older messages left out]"] : []), ...lines].join("\n");
}
