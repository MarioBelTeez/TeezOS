import { describe, expect, test } from "vitest";
import { approvalPrompt, matchApproval } from "./approval.ts";

describe("matchApproval", () => {
	test.each([
		["Allow.", "allow"],
		["Yes, go ahead.", "allow"],
		["OK", "allow"],
		["Sì.", "allow"],
		["Vai!", "allow"],
		["Va bene", "allow"],
		["Oui", "allow"],
		["Vas-y !", "allow"],
		["Deny.", "deny"],
		["No.", "deny"],
		["Stop!", "deny"],
		["Don't.", "deny"],
		["Non.", "deny"],
		["No, non farlo", "deny"],
		["Arrête", "deny"],
	])("%s → %s", (text, expected) => {
		expect(matchApproval(text)).toBe(expected);
	});

	test.each([
		["Yes, no, wait."],
		["I don't know"],
		["Non lo so"],
		["Je ne sais pas"],
		["What does it do?"],
		["Hmm"],
		[""],
		["Please look at the file and tell me what the function does before we change anything"],
	])("%s is unclear", (text) => {
		expect(matchApproval(text)).toBeNull();
	});
});

describe("approvalPrompt", () => {
	test("says what the tool wants in a few words", () => {
		expect(approvalPrompt("Claude", "Bash", { command: "npm run build -- --watch --mode production --verbose" })).toBe(
			"Claude wants to run a command: npm run build -- --watch --mode and so on. Allow or deny?",
		);
		expect(approvalPrompt("Claude", "Bash", { command: "rm x", description: "Delete the temp file" })).toBe("Claude wants to run a command: Delete the temp file. Allow or deny?");
		expect(approvalPrompt("Claude", "Edit", { file_path: "C:\\repo\\src\\a.ts" })).toBe("Claude wants to edit a.ts. Allow or deny?");
		expect(approvalPrompt("Codex", "WebFetch", { url: "https://www.example.com/x" })).toBe("Codex wants to open a page on example.com. Allow or deny?");
		expect(approvalPrompt("Claude", "mcp__github__create_issue", {})).toBe("Claude wants to use create issue from github. Allow or deny?");
	});
});
