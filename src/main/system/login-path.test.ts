import { describe, expect, test } from "vitest";
import { joinPaths, loginShellCommand, parseLoginPath, readUserPath, usualFolders, withUsualFolders } from "./login-path.ts";

describe("loginShellCommand", () => {
	test("an interactive login shell, so both .zprofile and .zshrc count", () => {
		const command = loginShellCommand("/bin/zsh");
		expect(command?.file).toBe("/bin/zsh");
		expect(command?.args.slice(0, 3)).toEqual(["-i", "-l", "-c"]);
	});

	test("not for a relative path or a shell that takes other options", () => {
		expect(loginShellCommand("zsh")).toBeNull();
		expect(loginShellCommand("/bin/tcsh")).toBeNull();
		expect(loginShellCommand("/usr/local/bin/nu")).toBeNull();
	});

	test("what the shell runs is what the parser reads", () => {
		const script = loginShellCommand("/bin/bash")?.args[3] ?? "";
		const [start, end] = [...script.matchAll(/echo (\w+)/g)].map((m) => m[1]);
		expect(parseLoginPath(`${start}\nPATH=/a:/b\n${end}\n`)).toBe("/a:/b");
	});
});

describe("parseLoginPath", () => {
	test("ignores what the start-up files print, even a PATH= line", () => {
		const output = "Welcome!\nPATH=/wrong\n__TEEZOS_ENV_START__\nHOME=/Users/a\nPATH=/opt/homebrew/bin:/usr/bin\nMANPATH=/x\n__TEEZOS_ENV_END__\nbye\n";
		expect(parseLoginPath(output)).toBe("/opt/homebrew/bin:/usr/bin");
	});

	test("null when the shell stopped early or has no PATH", () => {
		expect(parseLoginPath("")).toBeNull();
		expect(parseLoginPath("__TEEZOS_ENV_START__\nPATH=/a\n")).toBeNull();
		expect(parseLoginPath("__TEEZOS_ENV_START__\nHOME=/a\n__TEEZOS_ENV_END__")).toBeNull();
	});
});

test("joinPaths keeps the first of each folder, in order, and drops relative ones", () => {
	expect(joinPaths("/opt/homebrew/bin:/usr/bin/", ".:/usr/bin::bin:/bin", "")).toBe("/opt/homebrew/bin:/usr/bin:/bin");
	expect(joinPaths("/")).toBe("/");
});

test("the usual folders per system", () => {
	expect(usualFolders("darwin", "/Users/a")).toEqual(expect.arrayContaining(["/opt/homebrew/bin", "/Users/a/.local/bin"]));
	expect(usualFolders("linux", "/home/a")).toEqual(expect.arrayContaining(["/usr/local/bin", "/home/a/.npm-global/bin", "/snap/bin"]));
	expect(usualFolders("linux", "/home/a")).not.toContain("/opt/homebrew/bin");
	expect(usualFolders("win32", "C:\\Users\\a")).toEqual([]);
});

test("withUsualFolders adds the ones that exist, after what is there", () => {
	expect(withUsualFolders("/usr/bin", "linux", "/home/a", (folder) => folder === "/home/a/.npm-global/bin")).toBe("/usr/bin:/home/a/.npm-global/bin");
});

describe("readUserPath", () => {
	test("leaves Windows and dev runs alone", async () => {
		expect(await readUserPath({ packaged: true, env: { PATH: "C:\\Windows" }, platform: "win32" })).toBeNull();
		expect(await readUserPath({ packaged: false, env: { PATH: "/usr/bin" }, platform: "darwin" })).toBeNull();
	});

	test("keeps the inherited PATH, without an AppImage's folders, when the shell cannot be asked", async () => {
		const env = { APPDIR: "/tmp/.mount_x", PATH: "/tmp/.mount_x:/usr/bin:/bin", SHELL: "/bin/tcsh" };
		const result = await readUserPath({ packaged: true, env, platform: "linux", home: "/nowhere" });
		expect(result?.startsWith("/usr/bin:/bin")).toBe(true);
	});

	test.runIf(process.platform !== "win32")("asks a real shell", async () => {
		const result = await readUserPath({ packaged: true, env: { PATH: "/usr/bin:/bin:/teezos-test/bin", HOME: "/nowhere", SHELL: "/bin/bash" }, platform: "linux", home: "/nowhere" });
		expect(result?.split(":")).toEqual(expect.arrayContaining(["/usr/bin", "/teezos-test/bin"]));
	});
});
