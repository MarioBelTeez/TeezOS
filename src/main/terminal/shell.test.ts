import { describe, expect, test } from "vitest";
import { GIT_BASH, shellProgram, shellsAvailable, terminalEnv } from "./shell.ts";

const env = { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\m\\AppData\\Local" };
const PWSH7 = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
const has =
	(...paths: string[]) =>
	(p: string): boolean =>
		paths.includes(p);

describe("shellProgram", () => {
	test("auto: PowerShell 7 when installed, Windows PowerShell otherwise", () => {
		expect(shellProgram("auto", env, "win32", has(PWSH7))).toEqual({ file: PWSH7, args: ["-NoLogo"], title: "pwsh" });
		expect(shellProgram("auto", env, "win32", has())).toEqual({ file: "powershell.exe", args: ["-NoLogo"], title: "powershell" });
	});
	test("powershell is Windows PowerShell", () => {
		expect(shellProgram("powershell", env, "win32", has(PWSH7))).toEqual({ file: "powershell.exe", args: ["-NoLogo"], title: "powershell" });
	});
	test("gitbash is Git's bash when it exists, else auto", () => {
		expect(shellProgram("gitbash", env, "win32", has(GIT_BASH))).toEqual({ file: GIT_BASH, args: ["--login", "-i"], title: "bash" });
		expect(shellProgram("gitbash", env, "win32", has(PWSH7))).toEqual({ file: PWSH7, args: ["-NoLogo"], title: "pwsh" });
	});
	test("cmd is cmd.exe", () => {
		expect(shellProgram("cmd", env, "win32", has())).toEqual({ file: "cmd.exe", args: [], title: "cmd" });
	});
	test("off Windows the choice is ignored: $SHELL", () => {
		expect(shellProgram("cmd", { SHELL: "/bin/zsh" }, "linux", has())).toEqual({ file: "/bin/zsh", args: [], title: "shell" });
	});
	test("on macOS a login shell, and zsh when $SHELL is missing", () => {
		expect(shellProgram("auto", { SHELL: "/opt/homebrew/bin/fish" }, "darwin", has())).toEqual({ file: "/opt/homebrew/bin/fish", args: ["-l"], title: "shell" });
		expect(shellProgram("auto", {}, "darwin", has()).file).toBe("/bin/zsh");
		expect(shellProgram("auto", {}, "linux", has()).file).toBe("/bin/bash");
	});
});

describe("shellsAvailable", () => {
	test("says what auto means and whether Git Bash is there", () => {
		expect(shellsAvailable(env, "win32", has(PWSH7, GIT_BASH))).toEqual({ auto: "PowerShell 7", gitBash: true });
		expect(shellsAvailable(env, "win32", has())).toEqual({ auto: "Windows PowerShell", gitBash: false });
	});
});

describe("terminalEnv", () => {
	test("names the terminal and keeps the rest", () => {
		expect(terminalEnv({ PATH: "x", GONE: undefined }, "win32")).toEqual({ PATH: "x", TERM_PROGRAM: "TeezOS", COLORTERM: "truecolor" });
	});
	test("sets a UTF-8 language on macOS only when none is set", () => {
		expect(terminalEnv({}, "darwin")["LANG"]).toBe("en_US.UTF-8");
		expect(terminalEnv({ LANG: "fr_FR.UTF-8" }, "darwin")["LANG"]).toBe("fr_FR.UTF-8");
		expect(terminalEnv({ LC_ALL: "C" }, "darwin")).not.toHaveProperty("LANG");
		expect(terminalEnv({}, "linux")).not.toHaveProperty("LANG");
	});
	test("an AppImage's own variables stay out of the shell", () => {
		const env = terminalEnv({ APPIMAGE: "/a", APPDIR: "/b", HOME: "/h" }, "linux");
		expect(env).toEqual({ HOME: "/h", TERM_PROGRAM: "TeezOS", COLORTERM: "truecolor" });
	});
});
