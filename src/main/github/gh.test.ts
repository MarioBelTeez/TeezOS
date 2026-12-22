import { describe, expect, test, vi } from "vitest";
import { createGhCache, ghInstallCandidates, locateGh, probeGh } from "./gh.ts";
import type { GhStatus } from "../../shared/github-cli.ts";

describe("locateGh", () => {
	test("takes gh from an absolute PATH entry, never from the cwd or a relative entry", () => {
		const files = new Set([".\\gh.exe", "C:\\repo\\gh.exe", "C:\\Program Files\\GitHub CLI\\gh.exe"]);
		const found = locateGh({
			platform: "win32",
			pathEnv: ".;C:\\repo;C:\\Program Files\\GitHub CLI",
			cwd: "C:\\repo",
			exists: (f) => files.has(f),
			env: {},
		});
		expect(found).toBe("C:\\Program Files\\GitHub CLI\\gh.exe");
	});

	test("finds a just-installed gh that is not on this app's PATH yet", () => {
		const files = new Set(["C:\\Program Files\\GitHub CLI\\gh.exe"]);
		const found = locateGh({ platform: "win32", pathEnv: "C:\\Windows", exists: (f) => files.has(f), env: { ProgramFiles: "C:\\Program Files" } });
		expect(found).toBe("C:\\Program Files\\GitHub CLI\\gh.exe");
	});

	test("null when there is none", () => {
		expect(locateGh({ platform: "linux", pathEnv: "/usr/bin", exists: () => false, env: {} })).toBeNull();
	});

	test("install locations per platform", () => {
		expect(ghInstallCandidates("win32", { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" })).toContain("C:\\Users\\a\\AppData\\Local\\Programs\\GitHub CLI\\gh.exe");
		expect(ghInstallCandidates("darwin", {})).toContain("/opt/homebrew/bin/gh");
	});
});

type Call = readonly string[];
const ok = (stdout: string, stderr = "") => ({ stdout, stderr, failed: false, timedOut: false });

describe("probeGh", () => {
	test("not installed", async () => {
		expect(await probeGh({ locate: () => null })).toEqual({ installed: false, signedIn: false });
	});

	test("JSON auth status, and never asks for the token", async () => {
		const calls: Call[] = [];
		const status = await probeGh({
			locate: () => "C:\\gh.exe",
			run: async (_file, args) => {
				calls.push(args);
				if (args[0] === "--version") return ok("gh version 2.101.0 (2026-09-15)");
				return ok(JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: "octocat" }] } }));
			},
		});
		expect(status).toEqual({ installed: true, version: "2.101.0", signedIn: true, login: "octocat", host: "github.com" });
		expect(calls.flat()).not.toContain("--show-token");
		expect(calls.flat()).not.toContain("-t");
	});

	test("older gh without --json: falls back to the text form (on stderr)", async () => {
		const status = await probeGh({
			locate: () => "/usr/bin/gh",
			run: async (_file, args) => {
				if (args[0] === "--version") return ok("gh version 2.30.0 (2023-05-01)");
				if (args.includes("--json")) return { stdout: "", stderr: "unknown flag: --json", failed: true, timedOut: false };
				return { stdout: "", stderr: "github.com\n  ✓ Logged in to github.com as octocat (oauth_token)", failed: false, timedOut: false };
			},
		});
		expect(status).toMatchObject({ installed: true, version: "2.30.0", signedIn: true, login: "octocat" });
	});

	test("signed out (gh exits 1)", async () => {
		const status = await probeGh({
			locate: () => "/usr/bin/gh",
			run: async (_file, args) => {
				if (args[0] === "--version") return ok("gh version 2.30.0 (2023-05-01)");
				if (args.includes("--json")) return { stdout: "", stderr: "unknown flag: --json", failed: true, timedOut: false };
				return { stdout: "", stderr: "You are not logged into any GitHub hosts. To log in, run: gh auth login", failed: true, timedOut: false };
			},
		});
		expect(status).toEqual({ installed: true, version: "2.30.0", signedIn: false });
	});

	test("a gh that hangs is reported, not waited on", async () => {
		const status = await probeGh({
			locate: () => "/usr/bin/gh",
			run: async (_file, args) => (args[0] === "--version" ? ok("gh version 2.101.0") : { stdout: "", stderr: "", failed: true, timedOut: true }),
		});
		expect(status).toMatchObject({ installed: true, signedIn: false, error: "gh did not answer in time." });
	});
});

describe("the gh status cache", () => {
	const signedIn: GhStatus = { installed: true, signedIn: true, login: "octocat", host: "github.com" };

	test("peek never waits: null first, the answer once the background probe lands", async () => {
		let resolve!: (s: GhStatus) => void;
		const probe = vi.fn(() => new Promise<GhStatus>((r) => (resolve = r)));
		const cache = createGhCache({ probe });
		expect(cache.peek()).toBeNull();
		expect(cache.peek()).toBeNull();
		expect(probe).toHaveBeenCalledTimes(1);
		resolve(signedIn);
		await cache.read();
		expect(cache.peek()).toEqual(signedIn);
	});

	test("read is cached for the TTL, then asks again; peek refreshes stale answers behind the scenes", async () => {
		let t = 0;
		const probe = vi.fn(async () => signedIn);
		const cache = createGhCache({ probe, now: () => t, ttlMs: 1000 });
		await cache.read();
		await cache.read();
		expect(probe).toHaveBeenCalledTimes(1);
		t = 2000;
		expect(cache.peek()).toEqual(signedIn); // stale value returned at once…
		expect(probe).toHaveBeenCalledTimes(2); // …and refreshed behind it
	});

	test("invalidate (after a sign-in) asks again even within the TTL", async () => {
		const answers: GhStatus[] = [{ installed: true, signedIn: false }, signedIn];
		const cache = createGhCache({ probe: async () => answers.shift()!, ttlMs: 60_000 });
		expect((await cache.read()).signedIn).toBe(false);
		expect((await cache.invalidate()).login).toBe("octocat");
		expect(cache.peek()?.login).toBe("octocat");
	});

	test("a probe that throws becomes an error status with tokens scrubbed", async () => {
		const cache = createGhCache({ probe: async () => Promise.reject(new Error("boom gho_abcdefghijklmnopqrstuvwxyz")) });
		const status = await cache.read();
		expect(status.error).toBe("boom ***");
	});
});

describe("on this machine", () => {
	// Read-only: `gh --version` and `gh auth status`. Skipped where gh is not installed.
	test.skipIf(!locateGh())("probes the real gh without printing a token", async () => {
		const status = await probeGh();
		expect(status.installed).toBe(true);
		expect(JSON.stringify(status)).not.toMatch(/gh[opsu]_|github_pat_/);
	}, 20_000);
});
