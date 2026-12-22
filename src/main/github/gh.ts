import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import {
	NOT_INSTALLED,
	parseGhAuthJson,
	parseGhAuthText,
	parseGhVersion,
	scrubTokens,
	summarizeGhAccounts,
	type GhStatus,
} from "../../shared/github-cli.ts";
import { locateOnPath, type LocateOptions } from "../system/which.ts";

/**
 * The GitHub CLI on this machine: where it is, which version, who it is
 * signed in as. Asked without a terminal (GH_PROMPT_DISABLED, no TTY, short
 * timeout) and cached briefly, so a chat can read the login at start without
 * waiting on gh.
 */

function isFile(file: string): boolean {
	try {
		return statSync(file).isFile();
	} catch {
		return false;
	}
}

type Env = Readonly<Record<string, string | undefined>>;

/** Where installers put gh, for a PATH that predates the install (winget does not update a running app's PATH). */
export function ghInstallCandidates(platform: NodeJS.Platform, env: Env): string[] {
	if (platform === "win32") {
		const join = path.win32.join;
		return [
			join(env["ProgramFiles"] ?? "C:\\Program Files", "GitHub CLI", "gh.exe"),
			env["LOCALAPPDATA"] ? join(env["LOCALAPPDATA"], "Programs", "GitHub CLI", "gh.exe") : "",
			env["ProgramFiles(x86)"] ? join(env["ProgramFiles(x86)"], "GitHub CLI", "gh.exe") : "",
		].filter(Boolean);
	}
	if (platform === "darwin") return ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"];
	return ["/usr/bin/gh", "/usr/local/bin/gh", "/home/linuxbrew/.linuxbrew/bin/gh", "/snap/bin/gh"];
}

/** An absolute path to gh from PATH (never `.`, relative entries or a cwd), then the install locations. */
export function locateGh(options: LocateOptions & { readonly env?: Env } = {}): string | null {
	const platform = options.platform ?? process.platform;
	const exists = options.exists ?? isFile;
	const onPath = locateOnPath(platform === "win32" ? ["gh.exe"] : ["gh"], { ...options, platform, exists });
	if (onPath) return onPath;
	return ghInstallCandidates(platform, options.env ?? process.env).find((candidate) => exists(candidate)) ?? null;
}

const PROBE_TIMEOUT_MS = 8_000;

type Run = (file: string, args: readonly string[]) => Promise<{ stdout: string; stderr: string; failed: boolean; timedOut: boolean }>;

const runGh: Run = (file, args) =>
	new Promise((resolve) => {
		execFile(
			file,
			[...args],
			{
				windowsHide: true,
				timeout: PROBE_TIMEOUT_MS,
				encoding: "utf8",
				maxBuffer: 256 * 1024,
				// No prompts, no update nag, no colour codes in the text form.
				env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GH_SPINNER_DISABLED: "1", CLICOLOR: "0" },
			},
			(error, stdout, stderr) => {
				const timedOut = Boolean(error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed);
				resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), failed: Boolean(error), timedOut });
			},
		);
	});

/** Asks gh: version, then auth status (JSON when this gh has it, text otherwise). */
export async function probeGh(deps: { readonly locate?: () => string | null; readonly run?: Run } = {}): Promise<GhStatus> {
	const file = (deps.locate ?? (() => locateGh()))();
	if (!file) return NOT_INSTALLED;
	const run = deps.run ?? runGh;
	const versionOut = await run(file, ["--version"]);
	const version = parseGhVersion(versionOut.stdout);
	if (versionOut.failed && !version) {
		const why = versionOut.timedOut ? "gh did not answer in time." : scrubTokens(versionOut.stderr.trim().split(/\r?\n/).at(-1) ?? "") || "gh did not start.";
		return { installed: true, signedIn: false, error: why };
	}
	const base = { installed: true as const, ...(version ? { version } : {}) };

	const json = await run(file, ["auth", "status", "--json", "hosts"]);
	let accounts = parseGhAuthJson(json.stdout.trim());
	if (accounts === null) {
		if (json.timedOut) return { ...base, signedIn: false, error: "gh did not answer in time." };
		// An older gh without --json: the text form (it goes to stderr on some versions).
		const text = await run(file, ["auth", "status"]);
		if (text.timedOut) return { ...base, signedIn: false, error: "gh did not answer in time." };
		accounts = parseGhAuthText(`${text.stdout}\n${text.stderr}`);
	}
	return { ...base, ...summarizeGhAccounts(accounts) };
}

/**
 * A short-lived cache in front of probeGh. `read` waits for a fresh answer;
 * `peek` never waits — it returns what is known and refreshes behind it when
 * that is older than the TTL, for chat start.
 */
export function createGhCache(deps: { readonly probe: () => Promise<GhStatus>; readonly now?: () => number; readonly ttlMs?: number }) {
	const now = deps.now ?? Date.now;
	const ttl = deps.ttlMs ?? 60_000;
	let value: GhStatus | null = null;
	let at = 0;
	let inflight: Promise<GhStatus> | null = null;
	let generation = 0;

	const refresh = (): Promise<GhStatus> => {
		if (inflight) return inflight;
		const mine = ++generation;
		const started = deps
			.probe()
			.catch((error: unknown): GhStatus => ({ installed: true, signedIn: false, error: scrubTokens(error instanceof Error ? error.message : String(error)) }))
			.then((status) => {
				if (mine === generation) {
					value = status;
					at = now();
				}
				return status;
			})
			.finally(() => {
				if (inflight === started) inflight = null;
			});
		inflight = started;
		return started;
	};

	return {
		read(force = false): Promise<GhStatus> {
			if (!force && value && now() - at < ttl) return Promise.resolve(value);
			if (force && inflight) {
				// A probe started before (say) a sign-in finished may be stale: start over.
				inflight = null;
			}
			return refresh();
		},
		peek(): GhStatus | null {
			if (!value || now() - at >= ttl) void refresh();
			return value;
		},
		/** Forget the answer (after a sign-in, sign-out or install) and ask again. */
		invalidate(): Promise<GhStatus> {
			at = 0;
			inflight = null;
			return refresh();
		},
	};
}

export const ghStatus = createGhCache({ probe: () => probeGh() });
