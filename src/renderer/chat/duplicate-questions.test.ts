import { describe, expect, test } from "vitest";
import { withoutDuplicateQuestions, type Card } from "./reduce.ts";

const questions = [{ question: "Which colour?", options: ["Red", "Blue"] }];
const tool = (name: string, input: Record<string, unknown>, id = "t"): Card => ({ id, kind: "tool", toolUseId: id, name, input, status: "running", result: "" });
const approval = (toolName: string, input: Record<string, unknown>, id = "a"): Card => ({ id, kind: "approval", requestId: id, toolName, input, decision: "pending" });

describe("withoutDuplicateQuestions", () => {
	test("drops the AskUserQuestion tool card when its approval card is there", () => {
		const cards = [tool("AskUserQuestion", { questions }), approval("AskUserQuestion", { questions })];
		expect(withoutDuplicateQuestions(cards).map((c) => c.kind)).toEqual(["approval"]);
	});

	test("keeps the tool card when there is no approval for it (nothing else would show the question)", () => {
		const cards = [tool("AskUserQuestion", { questions })];
		expect(withoutDuplicateQuestions(cards)).toBe(cards);
	});

	test("only the card with the same questions goes; another question and other tools stay", () => {
		const other = [{ question: "Which size?", options: ["S", "M"] }];
		const cards = [tool("AskUserQuestion", { questions: other }, "t2"), tool("Read", { file_path: "a.ts" }, "t3"), tool("AskUserQuestion", { questions }, "t1"), approval("AskUserQuestion", { questions })];
		expect(withoutDuplicateQuestions(cards).map((c) => c.id)).toEqual(["t2", "t3", "a"]);
	});

	test("an Antigravity ask_question card is never dropped", () => {
		const cards = [tool("ask_question", { questions }), approval("AskUserQuestion", { questions })];
		expect(withoutDuplicateQuestions(cards)).toHaveLength(2);
	});
});
