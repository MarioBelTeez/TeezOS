import { describe, expect, it } from "vitest";
import { PEEK_MAX_CHARS, formatPeek, type PeekChat } from "./peek.ts";
import type { Card } from "../renderer/chat/reduce.ts";

const chat = (cards: Card[], running = false): PeekChat => ({ title: "Fix login", agent: "Claude", model: "opus", workspace: "teezai", running, cards });

describe("formatPeek", () => {
	it("says when no chat is in front", () => {
		expect(formatPeek(null)).toContain("No chat is open");
	});

	it("lists messages, tool calls one line each, and a pending approval", () => {
		const text = formatPeek(
			chat(
				[
					{ id: "1", kind: "user", text: "why does login fail?" },
					{ id: "2", kind: "tool", toolUseId: "t", name: "Bash", input: { command: "npm test\n-- login" }, status: "failed", result: "1 failed" },
					{ id: "3", kind: "assistant", text: "The token check is inverted." },
					{ id: "4", kind: "approval", requestId: "r", toolName: "Edit", input: {}, decision: "pending" },
					{ id: "5", kind: "turn", durationMs: 1, costUsd: 0 },
				],
				true,
			),
		);
		expect(text.split("\n")).toEqual([
			"Chat «Fix login» with Claude (opus) in teezai — working right now.",
			"User: why does login fail?",
			"  [Bash: npm test -- login] — failed: 1 failed",
			"Claude: The token check is inverted.",
			"  [waiting for the user to allow Edit]",
		]);
	});

	it("keeps the newest messages when the chat is long", () => {
		const cards: Card[] = Array.from({ length: 40 }, (_, i) => ({ id: String(i), kind: "assistant" as const, text: `${i} ${"x".repeat(3000)}` }));
		const text = formatPeek(chat(cards));
		expect(text.length).toBeLessThanOrEqual(PEEK_MAX_CHARS + 100);
		expect(text).toContain("[older messages left out]");
		expect(text).toContain("Claude: 39 ");
		expect(text).not.toContain("Claude: 0 ");
	});

	it("says when nothing has been said yet", () => {
		expect(formatPeek(chat([]))).toContain("Nothing has been said in it yet.");
	});
});
