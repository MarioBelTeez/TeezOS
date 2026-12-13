import { describe, expect, it } from "vitest";
import { EMPTY_CHAT } from "../../../src/renderer/chat/reduce.ts";
import { answerInput, answersMessage, foldPc, parsePcEvent, pcSubtitle, questionsOf, settlesPc } from "./pc-stream.ts";

describe("pc-stream", () => {
	it("parses the stream's events and drops junk", () => {
		expect(parsePcEvent('{"kind":"mirror-sync"}')).toEqual({ kind: "mirror-sync" });
		expect(parsePcEvent("not json")).toBeNull();
		expect(parsePcEvent("[1]")).toBeNull();
		expect(parsePcEvent('{"x":1}')).toBeNull();
	});

	it("folds the PC's events and leaves the hub's signals to a re-read", () => {
		const view = foldPc(EMPTY_CHAT, { kind: "mirror-user", text: "hi" });
		expect(view.cards).toHaveLength(1);
		expect(foldPc(view, { kind: "mirror-offline" })).toBe(view);
		expect(settlesPc({ kind: "mirror-offline" })).toBe(true);
		expect(settlesPc({ kind: "text-delta", sessionId: "", text: "x" })).toBe(false);
	});

	it("reads a question card and answers it the way the desktop does", () => {
		const input = { questions: [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] };
		expect(questionsOf("AskUserQuestion", input).map((q) => q.options.map((o) => o.label))).toEqual([["A", "B"]]);
		expect(questionsOf("Bash", input)).toEqual([]);
		expect(answerInput(input, { "Which?": "B" })).toEqual({ ...input, answers: { "Which?": "B" } });
	});

	it("writes answers as a message the way the desktop does", () => {
		expect(answersMessage({ "Which?": "B", "Why?": "speed" })).toBe("Which?\n→ B\n\nWhy?\n→ speed");
	});

	it("names a chat's place", () => {
		expect(pcSubtitle({ workspace: "TeezMind", agent: "agy", model: "" })).toBe("TeezMind · Antigravity");
	});
});
