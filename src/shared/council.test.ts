import { describe, expect, test } from "vitest";
import { teezCommand } from "../renderer/chat/commands.ts";
import { councilPrompt } from "./council.ts";

describe("council", () => {
	test("names the five advisors and ends with the question", () => {
		const text = councilPrompt("  Should I raise my prices?\n");
		for (const advisor of ["Contrarian", "First principles", "Expansionist", "Outsider", "Executor"]) expect(text).toContain(`- ${advisor}:`);
		expect(text.endsWith("Question:\nShould I raise my prices?")).toBe(true);
	});

	test("/council is a TeezOS command for every AI and keeps a multi-line question", () => {
		for (const agent of ["claude", "codex", "agy"] as const) {
			expect(teezCommand("/council Ship it?\nOr wait?", agent)).toEqual({ action: "council", argument: "Ship it?\nOr wait?" });
		}
	});
});
