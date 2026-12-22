import { describe, expect, test } from "vitest";
import { locateGit, locateNode, locateOnPath } from "./which.ts";

describe("locateOnPath", () => {
	test("skips relative entries, empty entries, UNC paths, and cwd on Windows", () => {
		const files = new Set([
			".\\git.exe",
			"C:\\Users\\alice\\repo\\git.exe",
			"\\\\attacker\\share\\git.exe",
			"C:\\Program Files\\Git\\cmd\\git.exe",
		]);
		const found = locateOnPath(["git.exe"], {
			platform: "win32",
			pathEnv: ".;;relative\\dir;\\\\attacker\\share;C:\\Users\\alice\\repo;\"C:\\Program Files\\Git\\cmd\"",
			cwd: "C:\\Users\\alice\\repo",
			exists: (f) => files.has(f),
		});
		expect(found).toBe("C:\\Program Files\\Git\\cmd\\git.exe");
	});

	test("skips relative entries and cwd on POSIX", () => {
		const files = new Set(["./git", "/tmp/repo/git", "/usr/bin/git"]);
		const found = locateOnPath(["git"], {
			platform: "linux",
			pathEnv: ".:/tmp/repo:relative:/usr/bin",
			cwd: "/tmp/repo",
			exists: (f) => files.has(f),
		});
		expect(found).toBe("/usr/bin/git");
	});

	test("returns null when only a relative or cwd binary exists", () => {
		const files = new Set([".\\node.exe", "C:\\repo\\node.exe"]);
		expect(
			locateNode({
				platform: "win32",
				pathEnv: ".;C:\\repo",
				cwd: "C:\\repo",
				exists: (f) => files.has(f),
			}),
		).toBeNull();
	});

	test("locateGit and locateNode resolve real binaries on this machine", () => {
		expect(locateGit()).toBeTruthy();
		expect(locateNode()).toBeTruthy();
	});
});
