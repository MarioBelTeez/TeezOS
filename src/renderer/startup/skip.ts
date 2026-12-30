/** The click or key that opened the window may still be on its way: a double click, an Enter held a little long. */
export const SKIP_AFTER_MS = 350;

const KEYS = new Set(["Escape", " ", "Enter"]);

/** Whether a key (null: a click or touch) skips the animation, this many milliseconds after its page opened. */
export function skips(key: { readonly key: string; readonly repeat: boolean } | null, sinceOpen: number): boolean {
	if (sinceOpen < SKIP_AFTER_MS) return false;
	return key === null || (KEYS.has(key.key) && !key.repeat);
}
