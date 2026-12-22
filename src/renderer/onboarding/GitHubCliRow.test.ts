import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { GitHubCliRow } from "./GitHubCliRow.tsx";
import type { GhStatus } from "../../shared/github-cli.ts";

const noop = (): void => {};
const html = (status: GhStatus | null, busy: "install" | "refresh" | null = null): string =>
	renderToStaticMarkup(
		createElement(GitHubCliRow, { status, busy, disabled: false, onInstall: noop, onSignIn: noop, onSignOut: noop, onRefresh: noop }),
	);

describe("GitHub CLI row", () => {
	test("checking", () => {
		const out = html(null);
		expect(out).toContain("Checking…");
		expect(out).not.toContain("Install");
		expect(out).not.toContain("Sign in");
	});

	test("not installed: Install", () => {
		const out = html({ installed: false, signedIn: false });
		expect(out).toContain("Not installed");
		expect(out).toContain(">Install<");
		expect(out).not.toContain("Sign out");
	});

	test("installed, signed out: Sign in, with the version", () => {
		const out = html({ installed: true, version: "2.101.0", signedIn: false });
		expect(out).toContain("Signed out");
		expect(out).toContain("Sign in");
		expect(out).toContain("v2.101.0");
		expect(out).not.toContain(">Install<");
	});

	test("signed in: who, and Sign out", () => {
		const out = html({ installed: true, signedIn: true, login: "octocat", host: "github.com" });
		expect(out).toContain("Signed in as octocat (github.com)");
		expect(out).toContain("Sign out");
		expect(out).not.toContain(">Sign in<");
	});

	test("installing", () => {
		expect(html({ installed: false, signedIn: false }, "install")).toContain("Installing…");
	});
});
