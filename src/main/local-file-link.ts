import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { toRelative } from "./workspace/guard.ts";

/**
 * Policy for opening local file links clicked in Markdown (chat replies,
 * Brain notes, previews).
 *
 * `shell.openPath` on Windows asks ShellExecute to run whatever handler is
 * registered for the file — for `.exe`, `.bat`, `.cmd`, `.ps1`, `.lnk`, `.vbs`,
 * `.js`, `.html`, `.reg`, `.msi` and friends that executes code. So only known
 * passive document/media/data types inside a pinned workspace or the vault may
 * be handed to `shell.openPath`. Everything else inside an allowed root is
 * revealed in Explorer (`shell.showItemInFolder`) instead; anything outside
 * every pinned workspace and the vault is refused.
 */

export const SAFE_OPEN_EXTENSIONS: ReadonlySet<string> = new Set([
	".md",
	".markdown",
	".txt",
	".pdf",
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".svg",
	".bmp",
	".ico",
	".csv",
	".tsv",
	".json",
	".jsonl",
	".yaml",
	".yml",
	".toml",
	".log",
	".rtf",
	".docx",
	".xlsx",
	".pptx",
	".odt",
	".ods",
	".odp",
	".mp3",
	".wav",
	".ogg",
	".flac",
	".m4a",
	".mp4",
	".webm",
]);

export type LocalFileDecision =
	| { readonly action: "open"; readonly path: string }
	| { readonly action: "reveal"; readonly path: string }
	| { readonly action: "deny"; readonly reason: string };

export type LocalFileDeps = {
	readonly realpath?: (target: string) => string;
	readonly isDirectory?: (target: string) => boolean;
	readonly pathApi?: typeof path.win32 | typeof path.posix;
};

const defaultRealpath = (target: string): string => realpathSync.native(target);
const defaultIsDirectory = (target: string): boolean => {
	try {
		return statSync(target).isDirectory();
	} catch {
		return false;
	}
};

/** True when `filePath` has a trailing NTFS alternate data stream (e.g. `doc.txt:hidden.exe`). */
function hasAlternateDataStream(filePath: string, isWindows: boolean): boolean {
	if (!isWindows) return false;
	const afterDrive = /^[a-zA-Z]:/.test(filePath) ? filePath.slice(2) : filePath;
	return afterDrive.includes(":");
}

/**
 * Decide what to do with a resolved local file path.
 * - Must exist and resolve (after following symlinks/junctions) inside one of `allowedRoots`.
 * - If `reveal` is requested, or the target is a directory, or its extension is not in
 *   `SAFE_OPEN_EXTENSIONS`, return `{ action: "reveal" }` so Explorer highlights it without running it.
 * - Otherwise return `{ action: "open" }`.
 */
export function decideLocalFileAction(
	filePath: string,
	allowedRoots: readonly string[],
	options: { readonly reveal?: boolean } = {},
	deps: LocalFileDeps = {},
): LocalFileDecision {
	const api = deps.pathApi ?? path;
	const isWindows = api.sep === "\\";
	const realpath = deps.realpath ?? defaultRealpath;
	const isDirectory = deps.isDirectory ?? defaultIsDirectory;

	if (!filePath || filePath.includes("\0")) {
		return { action: "deny", reason: "Invalid file path." };
	}
	if (hasAlternateDataStream(filePath, isWindows)) {
		return { action: "deny", reason: "Alternate data streams are not allowed." };
	}

	let realTarget: string;
	try {
		realTarget = realpath(filePath);
	} catch {
		return { action: "deny", reason: "File does not exist." };
	}

	let inside = false;
	for (const root of allowedRoots) {
		if (!root) continue;
		let realRoot: string;
		try {
			realRoot = realpath(root);
		} catch {
			continue;
		}
		if (toRelative(realRoot, realTarget, api) !== null) {
			inside = true;
			break;
		}
	}

	if (!inside) {
		return { action: "deny", reason: "Path is outside pinned workspaces and the vault." };
	}

	if (options.reveal || isDirectory(realTarget)) {
		return { action: "reveal", path: realTarget };
	}

	const ext = api.extname(realTarget).toLowerCase();
	if (SAFE_OPEN_EXTENSIONS.has(ext)) {
		return { action: "open", path: realTarget };
	}

	return { action: "reveal", path: realTarget };
}

/**
 * Resolve a relative Markdown href against a base folder (workspace or vault note folder),
 * stripping `#hash` and `?query` and decoding percent-escapes. Returns null for empty,
 * anchor-only, or malformed hrefs.
 */
export function resolveRelativeHref(
	href: string,
	baseDir: string,
	api: typeof path.win32 | typeof path.posix = path,
): string | null {
	const trimmed = href.trim();
	if (!trimmed || trimmed.startsWith("#") || !baseDir) return null;
	const clean = trimmed.replace(/[?#].*$/, "");
	if (!clean) return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(clean);
	} catch {
		return null;
	}
	if (!decoded || decoded.includes("\0")) return null;
	return api.resolve(baseDir, decoded);
}
