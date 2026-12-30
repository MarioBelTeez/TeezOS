/**
 * What differs between Windows, macOS and Linux in the interface: which key is
 * the app's, how a shortcut is written, and what the system calls its file
 * manager and its bin. Pure and shared by the window and the main process.
 */

export type KeyInput = {
	readonly key: string;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
};

/** Cmd+Tab and Cmd+` belong to macOS, so there these two stay on Control. */
const CONTROL_ON_MAC: ReadonlySet<string> = new Set(["tab", "`"]);

/**
 * Whether the app's shortcut key is down. Command on a Mac, where Control
 * belongs to the shell and to the text fields (Ctrl+K, Ctrl+A, Ctrl+E);
 * Control everywhere else (the Windows key counts too, as it always has).
 */
export function appModifier(event: KeyInput, platform: string): boolean {
	if (platform !== "darwin") return event.ctrlKey || event.metaKey;
	return CONTROL_ON_MAC.has(event.key.toLowerCase()) ? event.ctrlKey : event.metaKey;
}

/** The reverse: the flags a shortcut made in code must carry to pass `appModifier`. */
export function appModifierFlags(key: string, down: boolean, platform: string): { readonly ctrlKey: boolean; readonly metaKey: boolean } {
	const command = platform === "darwin" && !CONTROL_ON_MAC.has(key.toLowerCase());
	return { ctrlKey: down && !command, metaKey: down && command };
}

/**
 * The digit of an Alt+digit shortcut, or null. Option+1 types a symbol on a
 * Mac, so there the physical key decides.
 */
export function altDigit(event: { readonly key: string; readonly code: string; readonly alt: boolean }, platform: string): string | null {
	if (!event.alt) return null;
	if (/^[1-9]$/.test(event.key)) return event.key;
	return platform === "darwin" ? (/^Digit([1-9])$/.exec(event.code)?.[1] ?? null) : null;
}

const BACK: ReadonlySet<string> = new Set(["Left", "←"]);
const FORWARD: ReadonlySet<string> = new Set(["Right", "→"]);
const SHORTCUT = /\b((?:(?:Ctrl|Alt|Shift)\+)+)([A-Za-z0-9]{2,}|[^\s])/g;

/**
 * The shortcuts inside a text, written the way this system writes them:
 * "Save (Ctrl+S)" is "Save (⌘S)" on a Mac. Anything else is left as it is.
 */
export function shortcutText(text: string, platform: string): string {
	if (platform !== "darwin") return text;
	return text.replace(SHORTCUT, (_match, modifiers: string, key: string) => {
		// Redo has a key of its own there.
		if (modifiers === "Ctrl+" && key === "Y") return "⇧⌘Z";
		// Option+arrows move by word there: back and forward are Cmd+[ and Cmd+] (see keyDirection).
		if (modifiers === "Alt+" && BACK.has(key)) return "⌘[";
		if (modifiers === "Alt+" && FORWARD.has(key)) return "⌘]";
		// Dictation listens to Control on every system.
		const control = CONTROL_ON_MAC.has(key.toLowerCase()) || key === "Space";
		const has = (name: string): boolean => modifiers.includes(`${name}+`);
		return `${has("Ctrl") && control ? "⌃" : ""}${has("Alt") ? "⌥" : ""}${has("Shift") ? "⇧" : ""}${has("Ctrl") && !control ? "⌘" : ""}${key}`;
	});
}

export function fileManagerName(platform: string): string {
	if (platform === "win32") return "File Explorer";
	return platform === "darwin" ? "Finder" : "file manager";
}

export function trashName(platform: string): string {
	return platform === "win32" ? "Recycle Bin" : "Trash";
}
