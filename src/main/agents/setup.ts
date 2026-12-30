import { execFile, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { shell } from "electron";
import { listModels, resolveAgy } from "../agy/locate.ts";
import { resolveClaudeBinary } from "../claude/locator.ts";
import { resolveCodex } from "../codex/locate.ts";
import { codexStatus, probeCodex, readCodexVersion } from "../codex/status.ts";
import { locatePython, locateWatchScript } from "../feed/source.ts";
import { withUsualFolders } from "../system/login-path.ts";

function isFile(file: string): boolean {
	try {
		return statSync(file).isFile();
	} catch {
		return false;
	}
}

function locateDeps() {
	return {
		platform: process.platform,
		env: process.env,
		home: homedir(),
		pathEntries: (process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean),
		isFile,
	};
}

function locateClaude(): string | null {
	const d = locateDeps();
	const res = resolveClaudeBinary({
		platform: d.platform,
		home: d.home,
		pathEntries: d.pathEntries,
		isFile: d.isFile,
	});
	return res.ok ? res.path : null;
}

function locateCodex(): string | null {
	return resolveCodex(locateDeps());
}

function locateAgy(): string | null {
	return resolveAgy(locateDeps());
}

export type ProviderId = "claude" | "codex" | "agy";

export type ProviderState = {
	readonly id: ProviderId;
	readonly installed: boolean;
	readonly loggedIn: boolean;
	readonly detail?: string;
};

export type LoginResult = {
	readonly ok: boolean;
	readonly error?: string;
	readonly url?: string;
};

export type InstallResult = {
	readonly ok: boolean;
	readonly error?: string;
};

export type ExtrasStatus = {
	readonly ecc: { readonly installed: boolean };
	readonly feedTools: {
		readonly watchScript: boolean;
		readonly python: boolean;
		readonly ytdlp: boolean;
		readonly ffmpeg: boolean;
	};
};

const HTTPS_URL = /https:\/\/[^\s"'<>]+/i;
const LOGIN_TIMEOUT_MS = 3 * 60_000;
const INSTALL_TIMEOUT_MS = 3 * 60_000;
/** winget and brew bring dependencies along: yt-dlp alone is about 250 MB with its ffmpeg and Deno. */
const PACKAGE_TIMEOUT_MS = 20 * 60_000;

/** winget exit codes that mean the package is already there: no newer version, already installed (two forms). */
const WINGET_ALREADY_INSTALLED = new Set([0x8a15002b, 0x8a150061, 0x8a15010d]);

export function wingetAlreadyInstalled(code: unknown): boolean {
	return typeof code === "number" && WINGET_ALREADY_INSTALLED.has(code >>> 0);
}

type CommandError = { readonly message: string; readonly code?: unknown; readonly killed?: boolean };

/**
 * What to show when an install command fails. winget reports its errors on stdout, between
 * progress bars, so both streams are read and the drawing is dropped.
 */
export function describeCommandError(error: CommandError, stdout: string, stderr: string, timeoutMs: number): string {
	if (error.killed) {
		return `It was still running after ${Math.round(timeoutMs / 60_000)} minutes, so it was stopped. Check your connection and try again.`;
	}
	for (const output of [stderr, stdout]) {
		const lines = output
			.split(/[\r\n]+/)
			.map((line) => line.trim())
			.filter((line) => /[\p{L}\p{N}]{2}/u.test(line) && !/[\u2580-\u259f]/.test(line));
		if (lines.length === 0) continue;
		return (lines.find((line) => /^error\b/i.test(line)) ?? lines.slice(-3).join(" ")).slice(0, 400);
	}
	return typeof error.code === "number" ? `It failed with code 0x${(error.code >>> 0).toString(16)}.` : error.message;
}

/** npm's global folder belongs to root when Node came from a package manager or the nodejs.org installer. */
export function explainNpmError(message: string, platform: NodeJS.Platform): string | null {
	if (platform === "win32" || !/\bEACCES\b/.test(message)) return null;
	return "npm may not write to its global folder. Run `npm config set prefix ~/.npm-global` in the terminal, then try again.";
}

/** What to say when an installer itself is missing. */
export function missingCommand(command: string): string {
	if (command === "brew") return "Homebrew was not found. Install it from https://brew.sh, then try again.";
	return `${command} was not found on this computer.`;
}

/** Adds the entries of `latest` that `current` lacks, keeping the current order. Windows paths ignore case. */
export function mergeWindowsPath(current: string, latest: string): string {
	const key = (entry: string): string => entry.replace(/[\\/]+$/, "").toLowerCase();
	const entries = current.split(";").filter(Boolean);
	const seen = new Set(entries.map(key));
	for (const entry of latest.split(";").map((e) => e.trim()).filter(Boolean)) {
		if (seen.has(key(entry))) continue;
		seen.add(key(entry));
		entries.push(entry);
	}
	return entries.join(";");
}

/** Extracts the first HTTPS OAuth URL printed by a CLI login command. */
export function extractAuthUrl(text: string): string | null {
	const match = HTTPS_URL.exec(text);
	return match ? match[0].replace(/[),.;]+$/, "") : null;
}

/** Parses `claude auth status` JSON output safely. */
export function parseClaudeAuthStatus(output: string): { readonly loggedIn: boolean; readonly detail?: string } {
	try {
		const parsed = JSON.parse(output) as { loggedIn?: unknown; subscriptionType?: unknown; authMethod?: unknown };
		const loggedIn = parsed.loggedIn === true;
		const sub = typeof parsed.subscriptionType === "string" && parsed.subscriptionType ? parsed.subscriptionType : undefined;
		return sub ? { loggedIn, detail: sub } : { loggedIn };
	} catch {
		return { loggedIn: false };
	}
}

export async function checkClaude(): Promise<ProviderState> {
	const claudePath = locateClaude();
	if (!claudePath) return { id: "claude", installed: false, loggedIn: false };
	return new Promise((resolve) => {
		execFile(claudePath, ["auth", "status"], { windowsHide: true, timeout: 10_000 }, (error, stdout, stderr) => {
			if (error && !stdout) {
				resolve({ id: "claude", installed: true, loggedIn: false });
				return;
			}
			const parsed = parseClaudeAuthStatus(String(stdout || stderr));
			resolve({
				id: "claude",
				installed: true,
				loggedIn: parsed.loggedIn,
				...(parsed.detail ? { detail: parsed.detail } : {}),
			});
		});
	});
}

async function checkCodex(): Promise<ProviderState> {
	const status = await codexStatus({
		locate: locateCodex,
		version: readCodexVersion,
		probe: probeCodex,
	});
	if (status.available) return { id: "codex", installed: true, loggedIn: true };
	if (status.reason === "codex-not-found") return { id: "codex", installed: false, loggedIn: false };
	if (status.reason === "codex-unsupported") {
		return { id: "codex", installed: true, loggedIn: false, detail: `Unsupported version${status.version ? ` (${status.version})` : ""}` };
	}
	return { id: "codex", installed: true, loggedIn: false };
}

async function checkAgy(): Promise<ProviderState> {
	const agyPath = locateAgy();
	if (!agyPath) return { id: "agy", installed: false, loggedIn: false };
	const models = await listModels(agyPath);
	return { id: "agy", installed: true, loggedIn: models.length > 0 };
}

export async function readProviderStatuses(): Promise<ProviderState[]> {
	if (process.platform === "win32" && (!locateClaude() || !locateCodex() || !locateAgy())) {
		await refreshWindowsPath();
	}
	return Promise.all([checkClaude(), checkCodex(), checkAgy()]);
}

/**
 * Finds `npm` or `npx` on PATH or in standard Node.js install folders (so a fresh
 * Node.js install is found even when the parent shell's PATH predates it).
 */
export function resolveNodeBin(
	tool: "npm" | "npx",
	platform: NodeJS.Platform,
	env: Readonly<Record<string, string | undefined>>,
	home: string,
	isFileFn: (file: string) => boolean,
): { readonly cmd: string; readonly dir: string } | null {
	const win = platform === "win32";
	const joiner = win ? path.win32 : path.posix;
	const sep = win ? ";" : ":";
	const cmd = win ? `${tool}.cmd` : tool;
	const pathDirs = (env["PATH"] ?? env["Path"] ?? "").split(sep).map((d) => d.trim()).filter(Boolean);
	const fallbackDirs = win
		? [
				env["ProgramFiles"] ? joiner.join(env["ProgramFiles"], "nodejs") : "",
				"C:\\Program Files\\nodejs",
				env["ProgramFiles(x86)"] ? joiner.join(env["ProgramFiles(x86)"], "nodejs") : "",
				env["LOCALAPPDATA"] ? joiner.join(env["LOCALAPPDATA"], "Programs", "nodejs") : joiner.join(home, "AppData", "Local", "Programs", "nodejs"),
				env["NVM_SYMLINK"] ?? "",
			].filter(Boolean)
		: [
				"/opt/homebrew/bin",
				"/usr/local/bin",
				"/usr/bin",
				joiner.join(home, ".volta", "bin"),
				joiner.join(home, ".local", "bin"),
			];

	for (const dir of [...pathDirs, ...fallbackDirs]) {
		if (isFileFn(joiner.join(dir, cmd))) return { cmd, dir };
	}
	return null;
}

async function ensureNodeTool(tool: "npm" | "npx"): Promise<{ readonly ok: true; readonly cmd: string } | { readonly ok: false; readonly error: string }> {
	const win = process.platform === "win32";
	if (win) await refreshWindowsPath();
	let found = resolveNodeBin(tool, process.platform, process.env, homedir(), isFile);
	if (!found && win) {
		await wingetInstall("OpenJS.NodeJS.LTS");
		found = resolveNodeBin(tool, process.platform, process.env, homedir(), isFile);
	}
	if (!found) {
		void shell.openExternal("https://nodejs.org");
		return {
			ok: false,
			error: "Node.js is required to install this CLI. Install Node.js LTS from nodejs.org, then click One-Click Install again.",
		};
	}
	if (win) {
		const npmBin = path.win32.join(homedir(), "AppData", "Roaming", "npm");
		process.env["PATH"] = mergeWindowsPath(process.env["PATH"] ?? "", `${found.dir};${npmBin}`);
	} else if (!(process.env["PATH"] ?? "").split(":").includes(found.dir)) {
		process.env["PATH"] = [found.dir, process.env["PATH"] ?? ""].filter(Boolean).join(":");
	}
	return { ok: true, cmd: found.cmd };
}

function runBrowserAuth(command: string, args: readonly string[]): Promise<LoginResult> {
	return new Promise((resolve) => {
		let settled = false;
		let openedUrl: string | null = null;
		let outputTail = "";
		const child = spawn(command, [...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });

		const finish = (result: LoginResult): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};

		const timer = setTimeout(() => {
			try {
				child.kill();
			} catch {
				// ignore
			}
			finish({
				ok: false,
				error: "Sign-in timed out after 3 minutes. Try again or use the terminal.",
				...(openedUrl ? { url: openedUrl } : {}),
			});
		}, LOGIN_TIMEOUT_MS);

		const onData = (chunk: Buffer | string): void => {
			const text = String(chunk);
			outputTail = (outputTail + text).slice(-2000);
			if (!openedUrl) {
				const url = extractAuthUrl(text);
				if (url) {
					openedUrl = url;
					void shell.openExternal(url);
				}
			}
		};

		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.on("error", (error) => finish({ ok: false, error: error.message }));
		child.on("close", (code) => {
			if (code === 0) finish({ ok: true, ...(openedUrl ? { url: openedUrl } : {}) });
			else {
				finish({
					ok: false,
					error: outputTail.trim().split(/\r?\n/).slice(-3).join(" ") || `Sign-in exited with code ${code ?? "?"}.`,
					...(openedUrl ? { url: openedUrl } : {}),
				});
			}
		});
	});
}

export async function loginProvider(id: ProviderId): Promise<LoginResult> {
	if (process.platform === "win32") {
		const missing = id === "claude" ? !locateClaude() : id === "codex" ? !locateCodex() : !locateAgy();
		if (missing) await refreshWindowsPath();
	}
	if (id === "claude") {
		const claudePath = locateClaude();
		if (!claudePath) return { ok: false, error: "Claude Code is not installed yet." };
		return runBrowserAuth(claudePath, ["auth", "login"]);
	}
	if (id === "codex") {
		const codexPath = locateCodex();
		if (!codexPath) return { ok: false, error: "Codex is not installed yet." };
		return runBrowserAuth(codexPath, ["login"]);
	}
	const agyPath = locateAgy();
	if (!agyPath) return { ok: false, error: "Antigravity is not installed yet." };
	return runBrowserAuth(agyPath, ["models"]);
}

export async function installProvider(id: ProviderId): Promise<InstallResult> {
	if (id === "agy") {
		await shell.openExternal("https://antigravity.google");
		return { ok: true };
	}
	const nodeTool = await ensureNodeTool("npm");
	if (!nodeTool.ok) return nodeTool;
	const pkg = id === "claude" ? "@anthropic-ai/claude-code" : "@openai/codex@0.166";
	const res = await new Promise<InstallResult>((resolve) => {
		execFile(
			nodeTool.cmd,
			["install", "-g", pkg],
			{ windowsHide: true, timeout: INSTALL_TIMEOUT_MS, shell: process.platform === "win32" },
			(error, stdout, stderr) => {
				if (!error) {
					resolve({ ok: true });
					return;
				}
				const msg = String(stderr || error.message);
				if (/not recognized|ENOENT/i.test(msg)) {
					void shell.openExternal("https://nodejs.org");
					resolve({ ok: false, error: "Node.js is required to install this CLI. Install Node.js LTS from nodejs.org, then click One-Click Install again." });
					return;
				}
				resolve({ ok: false, error: explainNpmError(msg, process.platform) ?? (describeCommandError(error, String(stdout), String(stderr), INSTALL_TIMEOUT_MS) || "Install failed.") });
			},
		);
	});
	if (res.ok && process.platform === "win32") await refreshWindowsPath();
	// The first global install can create npm's folder, which was not there when PATH was read.
	else if (res.ok) process.env["PATH"] = withUsualFolders(process.env["PATH"] ?? "", process.platform, homedir());
	return res;
}

function hasBinary(name: string): Promise<boolean> {
	const finder = process.platform === "win32" ? "where.exe" : "which";
	return new Promise((resolve) => {
		execFile(finder, [name], { windowsHide: true, timeout: 5_000 }, (error) => resolve(!error));
	});
}

export async function readExtrasStatus(): Promise<ExtrasStatus> {
	const home = homedir();
	const pathEntries = (process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean);
	const eccInstalled = existsSync(path.join(home, ".claude", "ecc", "install-state.json"));
	const watchScript = locateWatchScript(home) !== null;
	const python = locatePython(process.platform, pathEntries, isFile) !== null;
	const [ytdlp, ffmpeg] = await Promise.all([hasBinary("yt-dlp"), hasBinary("ffmpeg")]);
	return {
		ecc: { installed: eccInstalled },
		feedTools: { watchScript, python, ytdlp, ffmpeg },
	};
}

/**
 * ECC's installer needs a profile (without one it only prints its help) and a yes or no on
 * hooks. Hooks run on every Claude Code tool call, so they stay off here.
 */
export const ECC_INSTALL_ARGS = ["-y", "ecc-universal@2.2.3", "install", "--target", "claude", "--profile", "developer", "--no-hooks"] as const;

export async function installEcc(): Promise<InstallResult> {
	const nodeTool = await ensureNodeTool("npx");
	if (!nodeTool.ok) return nodeTool;
	return new Promise((resolve) => {
		execFile(
			nodeTool.cmd,
			[...ECC_INSTALL_ARGS],
			{ windowsHide: true, timeout: INSTALL_TIMEOUT_MS, shell: process.platform === "win32" },
			(error, stdout, stderr) => {
				if (!error) {
					resolve({ ok: true });
					return;
				}
				const msg = String(stderr || error.message);
				if (/not recognized|ENOENT/i.test(msg)) {
					void shell.openExternal("https://nodejs.org");
					resolve({ ok: false, error: "Node.js is required to install ECC. Install Node.js LTS from nodejs.org, then try again." });
					return;
				}
				resolve({ ok: false, error: `ECC: ${describeCommandError(error, String(stdout), String(stderr), INSTALL_TIMEOUT_MS)}` });
			},
		);
	});
}

function runCommand(cmd: string, args: readonly string[]): Promise<InstallResult> {
	return new Promise((resolve) => {
		execFile(cmd, [...args], { windowsHide: true, timeout: PACKAGE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (!error || (cmd === "winget" && wingetAlreadyInstalled(error.code))) resolve({ ok: true });
			else if (error.code === "ENOENT") resolve({ ok: false, error: missingCommand(cmd) });
			else resolve({ ok: false, error: describeCommandError(error, String(stdout), String(stderr), PACKAGE_TIMEOUT_MS) });
		});
	});
}

/** An installer changes the PATH saved in Windows, not the one this app started with: pick up the new entries. */
function refreshWindowsPath(): Promise<void> {
	const script =
		"[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
	return new Promise((resolve) => {
		execFile(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", script],
			{ windowsHide: true, timeout: 15_000, encoding: "utf8" },
			(error, stdout) => {
				if (!error) process.env["PATH"] = mergeWindowsPath(process.env["PATH"] ?? "", stdout.trim());
				resolve();
			},
		);
	});
}

async function wingetInstall(id: string): Promise<InstallResult> {
	const res = await runCommand("winget", [
		"install",
		"--id",
		id,
		"-e",
		"--accept-package-agreements",
		"--accept-source-agreements",
		"--disable-interactivity",
		"--silent",
	]);
	await refreshWindowsPath();
	return res;
}

export async function installFeedTools(): Promise<InstallResult> {
	const current = await readExtrasStatus();
	const { python, ytdlp, ffmpeg } = current.feedTools;
	if (python && ytdlp && ffmpeg) return { ok: true };

	if (process.platform === "win32") {
		const failures: string[] = [];
		const install = async (name: string, id: string): Promise<void> => {
			const res = await wingetInstall(id);
			if (!res.ok) failures.push(`${name}: ${res.error ?? "install failed."}`);
		};
		// Installed earlier, but this app still has the PATH from before.
		await refreshWindowsPath();
		let tools = (await readExtrasStatus()).feedTools;
		if (!tools.python) await install("Python", "Python.Python.3.12");
		if (!tools.ytdlp) await install("yt-dlp", "yt-dlp.yt-dlp");
		// yt-dlp's package brings its own ffmpeg, so look again before downloading another one.
		tools = (await readExtrasStatus()).feedTools;
		if (!tools.ffmpeg) {
			await install("ffmpeg", "Gyan.FFmpeg");
			tools = (await readExtrasStatus()).feedTools;
		}
		const missing = [!tools.python && "Python", !tools.ytdlp && "yt-dlp", !tools.ffmpeg && "ffmpeg"].filter(Boolean);
		if (missing.length === 0) return { ok: true };
		if (failures.length > 0) return { ok: false, error: failures.join(" ") };
		return { ok: false, error: `Installed, but TeezOS can't see ${missing.join(", ")} yet. Close TeezOS, open it again and click Refresh.` };
	}

	if (process.platform === "darwin") {
		const pkgs: string[] = [];
		if (!python) pkgs.push("python");
		if (!ytdlp) pkgs.push("yt-dlp");
		if (!ffmpeg) pkgs.push("ffmpeg");
		return runCommand("brew", ["install", ...pkgs]);
	}

	return { ok: false, error: "Install python3, yt-dlp, and ffmpeg using your Linux package manager (e.g. apt or pacman)." };
}

/** GitHub CLI: winget on Windows, Homebrew on macOS, the same way as the other tools here. */
export async function installGhCli(): Promise<InstallResult> {
	if (process.platform === "win32") {
		return wingetInstall("GitHub.cli");
	}
	if (process.platform === "darwin") return runCommand("brew", ["install", "gh"]);
	await shell.openExternal("https://github.com/cli/cli#installation");
	return { ok: false, error: "Install gh with your Linux package manager; opened the install guide in your browser." };
}
