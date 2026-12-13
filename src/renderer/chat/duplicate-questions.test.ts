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

	test("matches on the question text, not the exact input (the approval's copy can carry extra fields)", () => {
		const approvalQuestions = [{ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] }];
		const cards = [tool("AskUserQuestion", { questions }), approval("AskUserQuestion", { questions: approvalQuestions })];
		expect(withoutDuplicateQuestions(cards).map((c) => c.kind)).toEqual(["approval"]);
	});

	test("an approval still pending after its tool call finished is shown as settled, not left open", () => {
		const finished: Card = { id: "t", kind: "tool", toolUseId: "t", name: "AskUserQuestion", input: { questions }, status: "failed", result: "Denied in TeezOS." };
		const result = withoutDuplicateQuestions([finished, approval("AskUserQuestion", { questions })]);
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ kind: "approval", decision: "deny" });
	});

	test("the same question asked again later stays open: each approval pairs with its own tool call, in order", () => {
		const first: Card = { id: "t1", kind: "tool", toolUseId: "t1", name: "AskUserQuestion", input: { questions }, status: "done", result: "Red" };
		const answered: Card = { id: "a1", kind: "approval", requestId: "a1", toolName: "AskUserQuestion", input: { questions }, decision: "allow" };
		const cards = [first, answered, tool("AskUserQuestion", { questions }, "t2"), approval("AskUserQuestion", { questions }, "a2")];
		const result = withoutDuplicateQuestions(cards);
		expect(result.map((c) => c.id)).toEqual(["a1", "a2"]);
		expect(result[1]).toMatchObject({ decision: "pending" });
	});

	test("an unreadable question input is never paired", () => {
		const cards = [tool("AskUserQuestion", { questions: "nope" }), approval("AskUserQuestion", { questions: 42 })];
		expect(withoutDuplicateQuestions(cards)).toHaveLength(2);
	});

	test("an Antigravity ask_question card is never dropped", () => {
		const cards = [tool("ask_question", { questions }), approval("AskUserQuestion", { questions })];
		expect(withoutDuplicateQuestions(cards)).toHaveLength(2);
	});
});
