import { describe, expect, it } from "vitest";
import { describeCommandError, ECC_INSTALL_ARGS, explainNpmError, extractAuthUrl, mergeWindowsPath, missingCommand, parseClaudeAuthStatus, resolveNodeBin, wingetAlreadyInstalled } from "./setup.ts";

describe("agent setup helpers", () => {
	it("extracts an https OAuth URL from CLI output", () => {
		expect(extractAuthUrl("Open https://claude.ai/oauth/authorize?code=123 in your browser.")).toBe(
			"https://claude.ai/oauth/authorize?code=123",
		);
		expect(extractAuthUrl("Visit (https://auth.openai.com/login), then continue")).toBe("https://auth.openai.com/login");
		expect(extractAuthUrl("no url here")).toBeNull();
	});

	it("parses claude auth status JSON", () => {
		expect(parseClaudeAuthStatus('{"loggedIn":true,"subscriptionType":"pro"}')).toEqual({
			loggedIn: true,
			detail: "pro",
		});
		expect(parseClaudeAuthStatus('{"loggedIn":false}')).toEqual({ loggedIn: false });
		expect(parseClaudeAuthStatus("not json")).toEqual({ loggedIn: false });
	});

	it("shows winget's own reason, which it prints on stdout between progress bars", () => {
		const error = { message: "Command failed: winget install --id yt-dlp.yt-dlp", code: 0x8a150011 };
		const stdout = "\r   - \r   \\ \r  \u2588\u2588\u2588\u2592\u2592  12 MB / 18 MB\r\nInstaller hash does not match\r\n";
		expect(describeCommandError(error, stdout, "", 60_000)).toBe("Installer hash does not match");
		expect(describeCommandError(error, "", "", 60_000)).toBe("It failed with code 0x8a150011.");
	});

	it("says when an install ran out of time", () => {
		const error = { message: "Command failed: winget install", killed: true };
		expect(describeCommandError(error, "Downloading", "", 20 * 60_000)).toContain("still running after 20 minutes");
	});

	it("prefers an error line over the end of a long help text", () => {
		const stderr = "Error: Unknown profile\nAvailable locales:\n  - de-DE\n  - uk-UA\n  - pl\n";
		expect(describeCommandError({ message: "x", code: 1 }, "", stderr, 1)).toBe("Error: Unknown profile");
	});

	it("says how to fix npm's folder on macOS and Linux, and names Homebrew when it is missing", () => {
		const denied = "npm error code EACCES\nnpm error syscall mkdir\nnpm error path /usr/local/lib/node_modules";
		expect(explainNpmError(denied, "darwin")).toContain("npm config set prefix");
		expect(explainNpmError(denied, "win32")).toBeNull();
		expect(explainNpmError("npm error code E404", "linux")).toBeNull();
		expect(missingCommand("brew")).toContain("https://brew.sh");
		expect(missingCommand("winget")).toBe("winget was not found on this computer.");
	});

	it("treats winget's already-installed codes as installed, signed or not", () => {
		expect(wingetAlreadyInstalled(0x8a15002b)).toBe(true);
		expect(wingetAlreadyInstalled(-1978335189)).toBe(true);
		expect(wingetAlreadyInstalled(0x8a150011)).toBe(false);
		expect(wingetAlreadyInstalled("ENOENT")).toBe(false);
	});

	it("adds new PATH entries once, after the ones already there", () => {
		expect(mergeWindowsPath("C:\\A;C:\\B\\", "c:\\b;C:\\New;;C:\\new\\")).toBe("C:\\A;C:\\B\\;C:\\New");
	});

	it("gives ECC a profile and leaves its hooks off", () => {
		expect(ECC_INSTALL_ARGS).toContain("--profile");
		expect(ECC_INSTALL_ARGS).toContain("--no-hooks");
	});

	it("finds npm.cmd in standard Windows Node.js folders even when startup PATH lacks it", () => {
		const files = new Set(["c:\\program files\\nodejs\\npm.cmd"]);
		const found = resolveNodeBin("npm", "win32", { PATH: "C:\\Windows\\System32" }, "C:\\Users\\user", (p) => files.has(p.toLowerCase()));
		expect(found).toEqual({ cmd: "npm.cmd", dir: "C:\\Program Files\\nodejs" });
	});

	it("prefers an npm entry already on PATH and returns null when Node.js is absent", () => {
		const files = new Set(["d:\\nvm\\nodejs\\npm.cmd"]);
		expect(resolveNodeBin("npm", "win32", { PATH: "C:\\Windows;D:\\nvm\\nodejs" }, "C:\\Users\\user", (p) => files.has(p.toLowerCase()))).toEqual({
			cmd: "npm.cmd",
			dir: "D:\\nvm\\nodejs",
		});
		expect(resolveNodeBin("npm", "win32", { PATH: "C:\\Windows" }, "C:\\Users\\user", () => false)).toBeNull();
	});
});
