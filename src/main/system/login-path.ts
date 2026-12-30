import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { withoutAppImage } from "./appimage.ts";

/**
 * The PATH the user has in their terminal, for an app that was not started
 * from one. macOS starts an app from the Dock with only /usr/bin:/bin:
 * /usr/sbin:/sbin, and a Linux launcher skips what ~/.bashrc adds, so
 * Homebrew, nvm, npm's global folder, and with them git, node and the AI
 * command lines, would all look uninstalled. Windows has no such split.
 *
 * The login shell is asked once, at the start. The usual folders are added
 * whatever it says, so a slow or odd shell still leaves a usable PATH.
 */

const START = "__TEEZOS_ENV_START__";
const END = "__TEEZOS_ENV_END__";
/** A shell that loads nvm takes about a second; one that hangs must not hold the app. */
const SHELL_TIMEOUT_MS = 4_000;
const MAX_OUTPUT = 4 * 1024 * 1024;

type Env = Readonly<Record<string, string | undefined>>;

/** `env` between two marks: works in bash, zsh and fish, whatever their start-up files print around it. */
export function loginShellCommand(shell: string): { readonly file: string; readonly args: readonly string[] } | null {
	if (!shell.startsWith("/")) return null;
	const name = path.posix.basename(shell);
	if (!["bash", "zsh", "fish", "sh", "dash", "ksh"].includes(name)) return null;
	return { file: shell, args: ["-i", "-l", "-c", `echo ${START}; /usr/bin/env; echo ${END}`] };
}

/** The PATH line between the marks, or null when the shell did not get that far. */
export function parseLoginPath(output: string): string | null {
	const from = output.indexOf(START);
	const to = output.indexOf(END, from);
	if (from < 0 || to < 0) return null;
	const line = output
		.slice(from + START.length, to)
		.split(/\r?\n/)
		.find((entry) => entry.startsWith("PATH="));
	return line?.slice("PATH=".length).trim() || null;
}

/** Where installers put command lines on macOS and Linux. */
export function usualFolders(platform: NodeJS.Platform, home: string): string[] {
	if (platform === "win32") return [];
	const join = path.posix.join;
	return [
		...(platform === "darwin" ? ["/opt/homebrew/bin", "/opt/homebrew/sbin"] : []),
		"/usr/local/bin",
		join(home, ".local", "bin"),
		join(home, ".npm-global", "bin"),
		join(home, ".volta", "bin"),
		join(home, ".bun", "bin"),
		...(platform === "linux" ? ["/home/linuxbrew/.linuxbrew/bin", "/snap/bin"] : []),
	];
}

/** Joins PATHs in order, each folder once; relative entries are dropped (see which.ts for why). */
export function joinPaths(...paths: readonly string[]): string {
	const seen = new Set<string>();
	for (const entry of paths.flatMap((value) => value.split(":"))) {
		const folder = entry.trim().replace(/(?<=.)\/+$/, "");
		if (folder.startsWith("/")) seen.add(folder);
	}
	return [...seen].join(":");
}

function isDirectory(folder: string): boolean {
	try {
		return statSync(folder).isDirectory();
	} catch {
		return false;
	}
}

/** `current` with the usual folders that exist on this computer added at the end. */
export function withUsualFolders(current: string, platform: NodeJS.Platform, home: string, exists: (folder: string) => boolean = isDirectory): string {
	return joinPaths(current, ...usualFolders(platform, home).filter(exists));
}

/** Runs the user's login shell for its PATH; null when there is none to ask or it did not answer. */
function askLoginShell(env: Env, platform: NodeJS.Platform): Promise<string | null> {
	const command = loginShellCommand(env["SHELL"] || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"));
	if (!command) return Promise.resolve(null);
	return new Promise((resolve) => {
		let output = "";
		// Its own session (detached): an interactive shell must not take over a terminal the app was started from.
		const child = spawn(command.file, [...command.args], {
			detached: true,
			stdio: ["ignore", "pipe", "ignore"],
			// No update question from Oh My Zsh in a shell nobody sees.
			env: { ...env, DISABLE_AUTO_UPDATE: "true" },
		});
		const finish = (): void => {
			clearTimeout(timer);
			resolve(parseLoginPath(output));
		};
		const timer = setTimeout(() => {
			try {
				// The whole group: what its start-up files are waiting for goes too.
				if (child.pid) process.kill(-child.pid, "SIGKILL");
			} catch {
				// Already gone.
			}
			finish();
		}, SHELL_TIMEOUT_MS);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			if (output.length < MAX_OUTPUT) output += chunk;
			// Something its start-up files left running can hold the pipe open: the end mark is enough.
			if (output.includes(END)) finish();
		});
		child.on("error", finish);
		child.on("close", finish);
	});
}

/**
 * The PATH this app should use, or null to keep the one it has: on Windows,
 * and in a dev run, which starts from a terminal.
 */
export async function readUserPath(options: { readonly packaged: boolean; readonly env: Env; readonly platform: NodeJS.Platform; readonly home?: string }): Promise<string | null> {
	const { packaged, platform, home = homedir() } = options;
	if (!packaged || platform === "win32") return null;
	const env = withoutAppImage(options.env);
	const login = await askLoginShell(env, platform);
	return withUsualFolders(joinPaths(login ?? "", env["PATH"] ?? ""), platform, home);
}
