import { altDigit, appModifier } from "../../shared/platform.ts";

/**
 * What a key pressed inside a browser page means: something for the browser
 * itself, one of the app's shortcuts (replayed on the app's window), or
 * nothing, and the page keeps it.
 */

export type PageKey = {
	readonly key: string;
	readonly code: string;
	readonly control: boolean;
	readonly meta: boolean;
	readonly shift: boolean;
	readonly alt: boolean;
};

export type PageKeyAction =
	| { readonly kind: "shortcut"; readonly action: "find" | "address" | "new-tab" | "close-tab" | "escape" }
	| { readonly kind: "reload"; readonly hard: boolean }
	| { readonly kind: "history"; readonly direction: "back" | "forward" }
	| { readonly kind: "zoom"; readonly step: -1 | 0 | 1 }
	| { readonly kind: "app"; readonly key: string; readonly ctrl: boolean; readonly shift: boolean; readonly alt: boolean };

/** The app's shortcuts a page should not swallow (see App.tsx). Ctrl+B/J/S stay the page's (webmail uses them); Ctrl+W closes the browser tab. */
const APP_KEYS: ReadonlySet<string> = new Set(["k", "p", "`", ",", "tab", "1", "2", "3", "4", "5", "6", "7"]);
const BROWSER_KEYS = { f: "find", l: "address", t: "new-tab", w: "close-tab" } as const;

/** Alt+arrows, or Cmd+[ and Cmd+] on a Mac, where Option+arrows move by word in a text field. */
function historyKey(input: PageKey, key: string, mod: boolean, platform: string): "back" | "forward" | null {
	if (platform === "darwin") return mod && !input.alt && !input.shift ? (key === "[" ? "back" : key === "]" ? "forward" : null) : null;
	return input.alt && !mod ? (key === "arrowleft" ? "back" : key === "arrowright" ? "forward" : null) : null;
}

export function pageKeyAction(input: PageKey, platform: string): PageKeyAction | null {
	const key = input.key.toLowerCase();
	const mod = appModifier({ key: input.key, ctrlKey: input.control, metaKey: input.meta }, platform);
	if (mod && !input.shift && key in BROWSER_KEYS) return { kind: "shortcut", action: BROWSER_KEYS[key as keyof typeof BROWSER_KEYS] };
	if (key === "f5" || (mod && key === "r")) return { kind: "reload", hard: input.shift || mod };
	const direction = historyKey(input, key, mod, platform);
	if (direction) return { kind: "history", direction };
	if (mod && (key === "=" || key === "+" || key === "-" || key === "0")) return { kind: "zoom", step: key === "0" ? 0 : key === "-" ? -1 : 1 };
	if (key === "escape") return { kind: "shortcut", action: "escape" };
	if (mod) return APP_KEYS.has(key) ? { kind: "app", key: input.key, ctrl: true, shift: input.shift, alt: input.alt } : null;
	const digit = altDigit(input, platform);
	return digit ? { kind: "app", key: digit, ctrl: false, shift: input.shift, alt: true } : null;
}
