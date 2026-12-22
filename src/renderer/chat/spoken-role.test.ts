import { describe, expect, test } from "vitest";
import { spokenRole, teezCommand } from "./commands.ts";

describe("spokenRole", () => {
	test("a message that only asks for the Orchestrator switches to it", () => {
		for (const text of ["go orchestrator", "go in orchestrator mode", "switch to orchestrator mode", "orchestrator mode on", "Orchestrator.", "please go into orchestrator mode!", "orch"]) {
			expect(spokenRole(text), text).toBe("orchestrator");
		}
	});

	test("and back to a plain chat", () => {
		for (const text of ["go plain", "back to plain chat", "switch to normal mode", "orchestrator off", "plain chat"]) {
			expect(spokenRole(text), text).toBe("plain");
		}
	});

	test("a sentence that only mentions the Orchestrator still goes to the AI", () => {
		for (const text of ["why is the orchestrator not using gemini", "go orchestrator and fix the build", "explain plain chat mode", "the orchestrator mode is broken"]) {
			expect(spokenRole(text), text).toBeNull();
		}
	});

	test("teezCommand runs it, typed or with a slash, for every AI", () => {
		expect(teezCommand("go in orchestrator mode", "agy")).toEqual({ action: "orchestrator", argument: "" });
		expect(teezCommand("/orchestrator", "codex")).toEqual({ action: "orchestrator", argument: "" });
		expect(teezCommand("/plain", "claude")).toEqual({ action: "plain", argument: "" });
	});
});
