import { describe, expect, test } from "vitest";
import { buildPickup } from "./handover.ts";
import type { Card } from "./reduce.ts";

const cards = [
	{ kind: "user", text: "fix the console windows" },
	{ kind: "assistant", text: "Found it: agy's helpers." },
	{ kind: "user", text: "now   add\n dictation" },
	{ kind: "assistant", text: "Dictation is built." },
] as unknown as Card[];

const FILE = "C:\\Users\\me\\.claude\\projects\\x\\0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d.jsonl";

describe("buildPickup", () => {
	test("points at the transcript and quotes only where the chat stopped", () => {
		const text = buildPickup(cards, "Claude", "TeezOS work", "0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d", FILE);
		expect(text).toBe(
			[
				"Picking up from the Claude chat «TeezOS work» (session 0b6f9c3e).",
				`Its full transcript is ${FILE} (JSON lines). Read it only if you need more than this.`,
				"Last thing I asked there: now add dictation",
				"Claude last said: Dictation is built.",
			].join("\n"),
		);
		expect(text).not.toContain("console windows");
	});

	test("a long last message is cut", () => {
		const long = [{ kind: "user", text: "x".repeat(1000) }] as unknown as Card[];
		expect(buildPickup(long, "Codex", "t", "0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d", FILE)).toContain(`${"x".repeat(400)}…`);
	});

	test("a chat with nothing said yet hands nothing over", () => {
		expect(buildPickup([], "Claude", "t", "0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d", FILE)).toBe("");
	});
});
