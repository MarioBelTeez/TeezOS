import { describe, expect, test } from "vitest";
import {
	ghContextLine,
	ghRowView,
	parseGhAuthJson,
	parseGhAuthText,
	parseGhVersion,
	scrubTokens,
	summarizeGhAccounts,
} from "./github-cli.ts";

const signedInJson = JSON.stringify({
	hosts: {
		"github.com": [
			{ state: "success", active: true, host: "github.com", login: "octocat", tokenSource: "keyring", scopes: "repo, workflow", gitProtocol: "https" },
		],
	},
});

describe("gh auth status --json hosts", () => {
	test("signed in: host and login, nothing else", () => {
		const accounts = parseGhAuthJson(signedInJson);
		expect(accounts).toEqual([{ host: "github.com", login: "octocat", active: true, ok: true }]);
		expect(summarizeGhAccounts(accounts!)).toEqual({ signedIn: true, login: "octocat", host: "github.com" });
	});

	test("signed out: no hosts", () => {
		const accounts = parseGhAuthJson('{"hosts":{}}');
		expect(accounts).toEqual([]);
		expect(summarizeGhAccounts(accounts!)).toEqual({ signedIn: false });
	});

	test("multiple hosts and accounts: github.com's active account wins", () => {
		const accounts = parseGhAuthJson(
			JSON.stringify({
				hosts: {
					"ghe.example.com": [{ state: "success", active: true, host: "ghe.example.com", login: "work-me" }],
					"github.com": [
						{ state: "success", active: false, host: "github.com", login: "old-me" },
						{ state: "success", active: true, host: "github.com", login: "me" },
					],
				},
			}),
		)!;
		expect(accounts).toHaveLength(3);
		expect(summarizeGhAccounts(accounts)).toEqual({ signedIn: true, login: "me", host: "github.com" });
	});

	test("only an enterprise host: that one", () => {
		const accounts = parseGhAuthJson(JSON.stringify({ hosts: { "ghe.example.com": [{ state: "success", active: true, host: "ghe.example.com", login: "work-me" }] } }))!;
		expect(summarizeGhAccounts(accounts)).toEqual({ signedIn: true, login: "work-me", host: "ghe.example.com" });
	});

	test("expired token: not signed in, marked expired, login kept for the label", () => {
		const accounts = parseGhAuthJson(
			JSON.stringify({ hosts: { "github.com": [{ state: "error", error: "HTTP 401: Bad credentials", active: true, host: "github.com", login: "octocat" }] } }),
		)!;
		expect(summarizeGhAccounts(accounts)).toEqual({ signedIn: false, login: "octocat", host: "github.com", expired: true });
	});

	test("never keeps a token field, even if one shows up", () => {
		const accounts = parseGhAuthJson(
			JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: "octocat", token: "gho_abcdefghijklmnop" }] } }),
		)!;
		expect(JSON.stringify(accounts)).not.toContain("gho_");
	});

	test("not JSON (an older gh): null, so the caller falls back to text", () => {
		expect(parseGhAuthJson("unknown flag: --json")).toBeNull();
		expect(parseGhAuthJson("[]")).toBeNull();
	});

	test("odd logins and hosts are dropped, not passed on", () => {
		const accounts = parseGhAuthJson(JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: "x; rm -rf /" }] } }))!;
		expect(accounts).toEqual([]);
	});
});

describe("gh auth status (text, older gh)", () => {
	test("gh 2.40+ signed in", () => {
		const text = [
			"github.com",
			"  ✓ Logged in to github.com account octocat (keyring)",
			"  - Active account: true",
			"  - Git operations protocol: https",
			"  - Token: gho_************************************",
			"  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'",
		].join("\n");
		const accounts = parseGhAuthText(text);
		expect(accounts).toEqual([{ host: "github.com", login: "octocat", active: true, ok: true }]);
		expect(summarizeGhAccounts(accounts).login).toBe("octocat");
	});

	test("pre-2.40 format: one account per host, no Active line", () => {
		const text = "github.com\n  ✓ Logged in to github.com as octocat (oauth_token)\n  ✓ Git operations for github.com configured to use https protocol.\n  ✓ Token: *******************";
		expect(summarizeGhAccounts(parseGhAuthText(text))).toEqual({ signedIn: true, login: "octocat", host: "github.com" });
	});

	test("expired", () => {
		const text = [
			"github.com",
			"  X Failed to log in to github.com account octocat (keyring)",
			"  - Active account: true",
			"  - The token in keyring is invalid.",
			"  - To re-authenticate, run: gh auth login -h github.com",
		].join("\n");
		expect(summarizeGhAccounts(parseGhAuthText(text))).toEqual({ signedIn: false, login: "octocat", host: "github.com", expired: true });
	});

	test("two accounts on github.com: the active one", () => {
		const text = [
			"github.com",
			"  ✓ Logged in to github.com account work (keyring)",
			"  - Active account: false",
			"  ✓ Logged in to github.com account home (keyring)",
			"  - Active account: true",
		].join("\n");
		expect(summarizeGhAccounts(parseGhAuthText(text)).login).toBe("home");
	});

	test("not logged in", () => {
		const accounts = parseGhAuthText("You are not logged into any GitHub hosts. To log in, run: gh auth login");
		expect(summarizeGhAccounts(accounts)).toEqual({ signedIn: false });
	});
});

describe("small parsers", () => {
	test("version", () => {
		expect(parseGhVersion("gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0")).toBe("2.101.0");
		expect(parseGhVersion("nope")).toBeUndefined();
	});

	test("token-shaped text is scrubbed", () => {
		expect(scrubTokens("bad token gho_abcdefghijklmnopqrstuvwxyz0123 and github_pat_11ABCDEFG0123456789_xyz")).toBe("bad token *** and ***");
	});
});

describe("the chat context line", () => {
	test("one line, with the login, when signed in", () => {
		const line = ghContextLine({ installed: true, signedIn: true, login: "octocat", host: "github.com" });
		expect(line).toBe("GitHub CLI (`gh`) is installed and signed in as octocat: use it for PRs, issues, releases and the GitHub API.");
		expect(line).not.toContain("\n");
	});

	test("names an enterprise host", () => {
		expect(ghContextLine({ installed: true, signedIn: true, login: "me", host: "ghe.example.com" })).toContain("as me on ghe.example.com:");
	});

	test("nothing when not installed, signed out, expired or unknown", () => {
		expect(ghContextLine(null)).toBe("");
		expect(ghContextLine({ installed: false, signedIn: false })).toBe("");
		expect(ghContextLine({ installed: true, signedIn: false })).toBe("");
		expect(ghContextLine({ installed: true, signedIn: false, login: "octocat", expired: true })).toBe("");
	});
});

describe("the Settings row", () => {
	test("states and buttons", () => {
		expect(ghRowView(null)).toMatchObject({ tone: "checking", actions: [] });
		expect(ghRowView({ installed: false, signedIn: false })).toMatchObject({ tone: "off", label: "Not installed", actions: ["install", "refresh"] });
		expect(ghRowView({ installed: true, signedIn: false })).toMatchObject({ tone: "warn", label: "Signed out", actions: ["sign-in", "refresh"] });
		expect(ghRowView({ installed: true, signedIn: true, login: "octocat", host: "github.com" })).toMatchObject({
			tone: "ready",
			label: "Signed in as octocat (github.com)",
			actions: ["sign-out", "refresh"],
		});
		expect(ghRowView({ installed: true, signedIn: false, login: "octocat", expired: true })).toMatchObject({ label: "Sign-in expired for octocat", actions: ["sign-in", "refresh"] });
	});
});
