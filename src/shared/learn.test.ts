import { describe, expect, test } from "vitest";
import { learnPrompt } from "./learn.ts";

describe("learnPrompt", () => {
	test("builds a structured skill-distillation prompt with or without a topic", () => {
		const general = learnPrompt();
		expect(general).toContain("teezos skills draft");
		expect(general).toContain("## When to Use");
		expect(general).toContain("## Pitfalls");
		expect(general).not.toContain("\u2014");

		const targeted = learnPrompt("electron silent updates");
		expect(targeted).toContain('"electron silent updates"');
		expect(targeted).toContain("Settings -> Skills");
	});
});
