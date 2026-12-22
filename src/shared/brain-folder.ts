/**
 * Default Brain folder naming, validation, and legacy-folder preservation.
 *
 * New installs default to `~/TeezOS Brain` and let the user pick a custom
 * folder name during onboarding. Existing setups that already have a pinned
 * `vaultPath` or an existing `~/TeezMind` folder keep using it untouched.
 */

export const DEFAULT_BRAIN_FOLDER_NAME = "TeezOS Brain";
export const LEGACY_BRAIN_FOLDER_NAME = "TeezMind";

const ILLEGAL_CHARS = /[<>:"|?*\x00-\x1f]/;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MAX_FOLDER_NAME_LENGTH = 100;

export type BrainNameValidation =
	| { readonly ok: true; readonly name: string }
	| { readonly ok: false; readonly reason: string };

/** Validates a single folder name (no path separators, no Windows-reserved names). */
export function validateBrainFolderName(raw: string): BrainNameValidation {
	const name = raw.trim();
	if (!name) return { ok: false, reason: "Folder name cannot be empty." };
	if (name.length > MAX_FOLDER_NAME_LENGTH) {
		return { ok: false, reason: `Folder name must be ${MAX_FOLDER_NAME_LENGTH} characters or fewer.` };
	}
	if (name === "." || name === "..") return { ok: false, reason: "Folder name cannot be '.' or '..'." };
	if (name.includes("/") || name.includes("\\")) {
		return { ok: false, reason: "Folder name must be a single folder name without slashes." };
	}
	if (ILLEGAL_CHARS.test(name)) {
		return { ok: false, reason: 'Folder name contains invalid characters (< > : " | ? *).' };
	}
	if (name.endsWith(".")) {
		return { ok: false, reason: "Folder name cannot end with a period." };
	}
	if (WINDOWS_RESERVED.test(name)) {
		return { ok: false, reason: `"${name}" is a reserved system name on Windows.` };
	}
	return { ok: true, name };
}

/** Joins a parent directory and a single folder name using the parent's separator style. */
export function joinBrainPath(parentDir: string, folderName: string): string {
	const sep = parentDir.includes("\\") ? "\\" : "/";
	const trimmed = parentDir.replace(/[\\/]+$/, "");
	if (!trimmed) return `${sep}${folderName}`;
	return `${trimmed}${sep}${folderName}`;
}

function basenameOf(folder: string): string {
	const trimmed = folder.replace(/[\\/]+$/, "");
	const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

function dirnameOf(folder: string): string {
	const trimmed = folder.replace(/[\\/]+$/, "");
	const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	if (slash <= 0) return trimmed;
	// Preserve Windows drive root like "C:\"
	if (slash === 2 && trimmed[1] === ":") return trimmed.slice(0, 3);
	return trimmed.slice(0, slash);
}

/**
 * Resolves the vault path on startup when `settings.vaultPath` is not yet set.
 * Existing `TeezMind` folders/workspaces always win so existing users never move.
 */
export function resolveDefaultVaultPath(opts: {
	readonly home: string;
	readonly workspaces: readonly { readonly name: string; readonly path: string }[];
	readonly isDirectory: (folder: string) => boolean;
}): string | null {
	const legacyPinned = opts.workspaces.find((w) => w.name.toLowerCase() === LEGACY_BRAIN_FOLDER_NAME.toLowerCase());
	if (legacyPinned) return legacyPinned.path;

	const defaultPinned = opts.workspaces.find((w) => w.name.toLowerCase() === DEFAULT_BRAIN_FOLDER_NAME.toLowerCase());
	if (defaultPinned) return defaultPinned.path;

	const legacyDir = joinBrainPath(opts.home, LEGACY_BRAIN_FOLDER_NAME);
	if (opts.isDirectory(legacyDir)) return legacyDir;

	const defaultDir = joinBrainPath(opts.home, DEFAULT_BRAIN_FOLDER_NAME);
	if (opts.isDirectory(defaultDir)) return defaultDir;

	return null;
}

/**
 * Default Starter Brain target shown in onboarding:
 * - If `~/TeezMind` already exists, surface it as existing so existing users keep it.
 * - Else if `~/TeezOS Brain` already exists, surface it as existing.
 * - Otherwise, propose a fresh `~/TeezOS Brain`.
 */
export function resolveStarterDefaultTarget(opts: {
	readonly home: string;
	readonly isDirectory: (folder: string) => boolean;
}): {
	readonly parentDir: string;
	readonly folderName: string;
	readonly path: string;
	readonly exists: boolean;
} {
	const legacyPath = joinBrainPath(opts.home, LEGACY_BRAIN_FOLDER_NAME);
	if (opts.isDirectory(legacyPath)) {
		return { parentDir: opts.home, folderName: LEGACY_BRAIN_FOLDER_NAME, path: legacyPath, exists: true };
	}
	const defaultPath = joinBrainPath(opts.home, DEFAULT_BRAIN_FOLDER_NAME);
	return {
		parentDir: opts.home,
		folderName: DEFAULT_BRAIN_FOLDER_NAME,
		path: defaultPath,
		exists: opts.isDirectory(defaultPath),
	};
}

/**
 * When the user picks a folder in onboarding's "Change Folder…" dialog,
 * avoid nesting `.../TeezOS Brain/TeezOS Brain` (or `.../MyBrain/MyBrain`)
 * if they picked a folder that already has the chosen Brain name.
 */
export function resolvePickedStarterTarget(
	pickedFolder: string,
	desiredFolderName: string,
): { readonly parentDir: string; readonly folderName: string; readonly path: string } {
	const valid = validateBrainFolderName(desiredFolderName);
	const folderName = valid.ok ? valid.name : DEFAULT_BRAIN_FOLDER_NAME;
	const base = basenameOf(pickedFolder);
	if (base && base.toLowerCase() === folderName.toLowerCase()) {
		const parentDir = dirnameOf(pickedFolder);
		if (parentDir !== pickedFolder) {
			return { parentDir, folderName: base, path: joinBrainPath(parentDir, base) };
		}
	}
	return { parentDir: pickedFolder, folderName, path: joinBrainPath(pickedFolder, folderName) };
}
