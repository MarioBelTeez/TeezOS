/**
 * The GitHub CLI (`gh`) as TeezOS sees it: installed or not, signed in as
 * whom. Pure parsing of `gh --version` and `gh auth status`, so it is tested
 * without a disk or a network.
 *
 * Only the host, the login and whether the token works are read. The token
 * itself never leaves gh: `--show-token` is never passed, JSON is read field by
 * field from a fixed list, and any error text is scrubbed of token-shaped
 * strings before it goes anywhere.
 */

export type GhAccount = {
	readonly host: string;
	readonly login: string;
	readonly active: boolean;
	/** The token works (gh's "success" / "✓ Logged in"). */
	readonly ok: boolean;
};

/** What the window and the chat context get. No token, no path. */
export type GhStatus = {
	readonly installed: boolean;
	readonly version?: string;
	readonly signedIn: boolean;
	readonly login?: string;
	readonly host?: string;
	/** Signed in once, but gh says the token no longer works. */
	readonly expired?: boolean;
	/** gh could not be asked (timed out, crashed); the text is scrubbed. */
	readonly error?: string;
};

export const NOT_INSTALLED: GhStatus = { installed: false, signedIn: false };

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})(?::\d{1,5})?$/;

export const isGhLogin = (value: unknown): value is string => typeof value === "string" && LOGIN.test(value);
export const isGhHost = (value: unknown): value is string => typeof value === "string" && HOST.test(value);

/** Anything that looks like a GitHub token becomes ***. */
export function scrubTokens(text: string): string {
	return text.replace(/\b(?:gh[opsur]_[A-Za-z0-9_]{6,}|github_pat_[A-Za-z0-9_]{10,})/g, "***");
}

/** "gh version 2.101.0 (2026-09-15)" → "2.101.0". */
export function parseGhVersion(text: string): string | undefined {
	return /gh version (\d+\.\d+\.\d+[\w.-]*)/i.exec(text)?.[1];
}

/**
 * `gh auth status --json hosts` (gh 2.69+). Null when the text is not that
 * JSON — an older gh, which then gets the text form.
 */
export function parseGhAuthJson(text: string): GhAccount[] | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null) return null;
	const hosts = (parsed as { hosts?: unknown }).hosts;
	if (typeof hosts !== "object" || hosts === null || Array.isArray(hosts)) return null;
	const accounts: GhAccount[] = [];
	for (const [hostKey, entries] of Object.entries(hosts as Record<string, unknown>)) {
		if (!Array.isArray(entries)) continue;
		for (const entry of entries) {
			if (typeof entry !== "object" || entry === null) continue;
			const e = entry as Record<string, unknown>;
			const host = typeof e["host"] === "string" ? e["host"] : hostKey;
			const login = e["login"];
			if (!isGhHost(host) || !isGhLogin(login)) continue;
			accounts.push({ host, login, active: e["active"] === true, ok: e["state"] === "success" });
		}
	}
	return accounts;
}

/**
 * `gh auth status` as text, for a gh without `--json`. Hosts are the
 * unindented lines; under each, one block per account:
 *   ✓ Logged in to github.com account octocat (keyring)      (gh 2.40+)
 *   ✓ Logged in to github.com as octocat (oauth_token)       (older)
 *   X Failed to log in to github.com account octocat (keyring)
 *   - Active account: true
 */
export function parseGhAuthText(text: string): GhAccount[] {
	const accounts: { host: string; login: string; active: boolean; ok: boolean }[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		const good = /Logged in to (\S+) (?:account|as) (\S+)/i.exec(line);
		const bad = /Failed to log in to (\S+) (?:account|as) (\S+)/i.exec(line);
		const match = good ?? bad;
		if (match) {
			const host = match[1]!.replace(/:$/, "");
			const login = match[2]!.replace(/[(),:]+$/, "");
			if (isGhHost(host) && isGhLogin(login)) accounts.push({ host, login, active: false, ok: Boolean(good) });
			continue;
		}
		const active = /^-\s*Active account:\s*(true|false)/i.exec(line);
		const last = accounts.at(-1);
		if (active && last) last.active = active[1]!.toLowerCase() === "true";
	}
	// Before gh 2.40 there was one account per host and no "Active account" line.
	const hosts = new Set(accounts.map((a) => a.host));
	for (const host of hosts) {
		const onHost = accounts.filter((a) => a.host === host);
		if (onHost.length === 1 && !/Active account:/i.test(text)) onHost[0]!.active = true;
	}
	return accounts;
}

/**
 * Who gh will act as. github.com's active account first, then any host's
 * active account that works. Accounts that exist but whose token fails make
 * it "expired" rather than "signed out".
 */
export function summarizeGhAccounts(accounts: readonly GhAccount[]): Pick<GhStatus, "signedIn" | "login" | "host" | "expired"> {
	const usable = accounts.filter((a) => a.ok);
	const pick =
		usable.find((a) => a.host === "github.com" && a.active) ??
		usable.find((a) => a.host === "github.com") ??
		usable.find((a) => a.active) ??
		usable[0];
	if (pick) return { signedIn: true, login: pick.login, host: pick.host };
	const stale = accounts.find((a) => a.host === "github.com" && a.active) ?? accounts.find((a) => a.active) ?? accounts[0];
	if (stale) return { signedIn: false, login: stale.login, host: stale.host, expired: true };
	return { signedIn: false };
}

/** The one line every chat gets when gh is signed in; empty otherwise. */
export function ghContextLine(status: GhStatus | null | undefined): string {
	if (!status?.installed || !status.signedIn || !isGhLogin(status.login)) return "";
	const where = status.host && status.host !== "github.com" && isGhHost(status.host) ? ` on ${status.host}` : "";
	return `GitHub CLI (\`gh\`) is installed and signed in as ${status.login}${where}: use it for PRs, issues, releases and the GitHub API.`;
}

export type GhRowAction = "install" | "sign-in" | "sign-out" | "refresh";

/** What the Settings row shows for a status. */
export function ghRowView(status: GhStatus | null): {
	readonly tone: "checking" | "ready" | "warn" | "off";
	readonly label: string;
	readonly actions: readonly GhRowAction[];
} {
	if (!status) return { tone: "checking", label: "Checking…", actions: [] };
	if (!status.installed) return { tone: "off", label: "Not installed", actions: ["install", "refresh"] };
	if (status.signedIn && status.login) {
		return { tone: "ready", label: `Signed in as ${status.login} (${status.host ?? "github.com"})`, actions: ["sign-out", "refresh"] };
	}
	if (status.expired) {
		return { tone: "warn", label: `Sign-in expired${status.login ? ` for ${status.login}` : ""}`, actions: ["sign-in", "refresh"] };
	}
	if (status.error) return { tone: "warn", label: "Could not check", actions: ["sign-in", "refresh"] };
	return { tone: "warn", label: "Signed out", actions: ["sign-in", "refresh"] };
}
