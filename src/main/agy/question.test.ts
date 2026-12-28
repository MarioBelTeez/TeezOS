import { describe, expect, test } from "vitest";
import { AgyEventConverter } from "./events.ts";
import { findQuestion } from "./question.ts";

const questions = [{ question: "Red or blue?", options: ["Red", "Blue"] }];
const log = [
	{ step_index: 1, type: "PLANNER_RESPONSE", tool_calls: [{ name: "ask_question", args: { questions: JSON.stringify(questions) } }] },
	{ step_index: 2, type: "GENERIC", content: "A1: User Skipped" },
]
	.map((entry) => JSON.stringify(entry))
	.join("\n");

describe("findQuestion", () => {
	test("reads the questions and the reply from the log", () => {
		expect(findQuestion(log, 2)).toEqual({ input: { questions }, answer: "A1: User Skipped" });
	});

	test("any other step, or a broken log, is not a question", () => {
		expect(findQuestion(log, 3)).toBeNull();
		expect(findQuestion("not json", 2)).toBeNull();
	});

	test("the converter turns agy's unknown step into an ask_question card", () => {
		const converter = new AgyEventConverter({ model: "", questionAt: (_, step) => findQuestion(log, step) });
		const events = converter.push({ event: "step_update", step_update: { conversation_id: "c", step_index: 2, state: "DONE", step_type: "unknown" } });
		expect(events).toMatchObject([
			{ kind: "tool-start", name: "ask_question", input: { questions } },
			{ kind: "tool-end", content: "A1: User Skipped", isError: false },
		]);
	});
});
