import { describe, expect, test } from "vitest";
import { ROLE_OPTIONS, modelLabel, roleLabel } from "./composer-labels.ts";

describe("role picker", () => {
	test("an Orchestrator chat reads Orchestrator, any other chat Plain chat", () => {
		expect(roleLabel({ lead: true })).toBe("Orchestrator");
		expect(roleLabel({})).toBe("Plain chat");
		expect(roleLabel(null)).toBe("Plain chat");
	});
	test("two roles, Orchestrator first", () => {
		expect(ROLE_OPTIONS.map((o) => o.label)).toEqual(["Orchestrator", "Plain chat"]);
	});
});

describe("modelLabel", () => {
	test("names the model only; the role has its own picker now", () => {
		expect(modelLabel({ agent: "claude", model: "opus", lead: true })).toBe("Opus 5.5");
		expect(modelLabel({ agent: "claude", model: "sonnet" })).toBe("Sonnet 5.5");
	});
	test("no chat yet shows the first Claude model; a model no longer offered shows its id", () => {
		expect(modelLabel(null)).toBe("Opus 5.5");
		expect(modelLabel({ agent: "codex", model: "gpt-old" })).toBe("gpt-old");
	});
});
