import { statSync } from "node:fs";
import path from "node:path";

/**
 * Resolve trusted system executables (`git`, `node`) by walking PATH ourselves,
 * skipping relative entries (`.`, `..`, empty segments) and any workspace cwd.
 *
 * Spawning a bare name with `cwd = workspace` can execute a repo-planted
 * `git.exe`/`node.exe` if PATH contains `.` or a relative entry. Resolving once
 * to an absolute path and caching it removes that risk and avoids repeated
 * PATH scans.
 */

function isFile(file: string): boolean {
	try {
		return statSync(file).isFile();
	} catch {
		return false;
	}
}

function isAbsoluteDir(entry: string, windows: boolean): boolean {
	if (!entry) return false;
	if (windows) {
		// Require a real drive root (`C:\...`); reject relative paths and UNC (`\\server\...`).
		return /^[a-zA-Z]:[\\/]/.test(entry);
	}
	return entry.startsWith("/");
}

export type LocateOptions = {
	readonly platform?: NodeJS.Platform;
	readonly pathEnv?: string;
	readonly exists?: (file: string) => boolean;
	readonly cwd?: string;
};

export function locateOnPath(names: readonly string[], options: LocateOptions = {}): string | null {
	const platform = options.platform ?? process.platform;
	const windows = platform === "win32";
	const delimiter = windows ? ";" : ":";
	const pathEnv = options.pathEnv ?? process.env["PATH"] ?? "";
	const exists = options.exists ?? isFile;
	const api = windows ? path.win32 : path.posix;
	const normCwd = options.cwd
		? (windows ? api.normalize(options.cwd).replace(/[\\/]+$/, "").toLowerCase() : api.normalize(options.cwd).replace(/\/+$/, ""))
		: null;

	const entries = pathEnv.split(delimiter);
	for (const rawEntry of entries) {
		const entry = rawEntry.trim().replace(/^"(.*)"$/, "$1");
		if (!isAbsoluteDir(entry, windows)) continue;
		const clean = windows ? entry.replace(/[\\/]+$/, "") : entry.replace(/\/+$/, "");
		if (normCwd !== null) {
			const normEntry = windows ? api.normalize(clean).replace(/[\\/]+$/, "").toLowerCase() : api.normalize(clean).replace(/\/+$/, "");
			if (normEntry === normCwd) continue;
		}
		for (const name of names) {
			const candidate = windows ? `${clean}\\${name}` : `${clean}/${name}`;
			if (exists(candidate)) return candidate;
		}
	}
	return null;
}

const cache = new Map<string, string>();

/** Clear cached binary paths (for tests). */
export function resetBinaryCache(): void {
	cache.clear();
}

export function locateGit(options?: LocateOptions): string | null {
	if (!options) {
		const hit = cache.get("git");
		if (hit) return hit;
	}
	const platform = options?.platform ?? process.platform;
	const found = locateOnPath(platform === "win32" ? ["git.exe"] : ["git"], options);
	if (!options && found) cache.set("git", found);
	return found;
}

export function locateNode(options?: LocateOptions): string | null {
	if (!options) {
		const hit = cache.get("node");
		if (hit) return hit;
	}
	const platform = options?.platform ?? process.platform;
	const found = locateOnPath(platform === "win32" ? ["node.exe"] : ["node"], options);
	if (!options && found) cache.set("node", found);
	return found;
}
