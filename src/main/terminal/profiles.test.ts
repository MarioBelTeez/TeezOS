import { describe, expect, test } from "vitest";
import { GH_PROFILE_ARGS, ghCommandLine, terminalProgram } from "./service.ts";

describe("terminal profiles", () => {
	test("codex-login opens a shell running `codex login`, and stays open after", () => {
		const program = terminalProgram("codex-login");
		expect(program.args.join(" ")).toContain("codex login");
		expect(program.title).toBe("codex login");
	});

	test("gh-login opens gh's browser sign-in over https, and stays open after", () => {
		const program = terminalProgram("gh-login");
		const line = program.args.join(" ");
		expect(line).toMatch(/auth login --hostname github\.com --web --git-protocol https/);
		expect(program.title).toBe("gh auth login");
	});

	test("gh-logout and gh-pr-create run only their fixed commands", () => {
		expect(terminalProgram("gh-logout").args.join(" ")).toContain("auth logout --hostname github.com");
		expect(terminalProgram("gh-pr-create").args.join(" ")).toContain("pr create --web");
		expect(GH_PROFILE_ARGS["gh-login"]).not.toContain("--with-token");
	});
});

describe("gh command line", () => {
	test("PowerShell: the absolute path, quoted and called with &", () => {
		expect(ghCommandLine("C:\\Program Files\\GitHub CLI\\gh.exe", ["auth", "login"], true)).toBe("& 'C:\\Program Files\\GitHub CLI\\gh.exe' auth login");
		expect(ghCommandLine("C:\\it's\\gh.exe", ["pr", "create"], true)).toBe("& 'C:\\it''s\\gh.exe' pr create");
	});

	test("POSIX: single-quoted path", () => {
		expect(ghCommandLine("/opt/homebrew/bin/gh", ["auth", "logout"], false)).toBe("'/opt/homebrew/bin/gh' auth logout");
		expect(ghCommandLine("/it's/gh", ["auth", "logout"], false)).toBe("'/it'\\''s/gh' auth logout");
	});

	test("bare gh when it cannot be found", () => {
		expect(ghCommandLine(null, ["auth", "login"], true)).toBe("gh auth login");
	});
});
