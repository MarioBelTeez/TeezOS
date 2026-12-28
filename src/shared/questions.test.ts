import { describe, expect, test } from "vitest";
import { isBlankAnswers } from "./questions.ts";

describe("isBlankAnswers", () => {
	test("Antigravity's empty reply is not an answer", () => {
		expect(isBlankAnswers("A1: \nA2: ")).toBe(true);
		expect(isBlankAnswers("A1: User Skipped")).toBe(true);
		expect(isBlankAnswers("Created At: 2026-01-01T10:00:00+01:00\nCompleted At: 2026-01-01T10:00:01+01:00\nA1: ")).toBe(true);
	});

	test("a real answer, or any other result, is", () => {
		expect(isBlankAnswers("A1: Red\nA2: ")).toBe(false);
		expect(isBlankAnswers("Red")).toBe(false);
		expect(isBlankAnswers("")).toBe(false);
	});
});
