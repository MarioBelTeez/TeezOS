/**
 * The windows the app is drawn in: the main one, and one per panel moved out
 * (see popout-store.ts). All of them are driven by the main window's code, so
 * the global `window` and `document` always mean the main one; whatever must
 * act where the user is goes through here.
 */

const extra = new Set<Window>();
const installers = new Map<(win: Window) => () => void, Map<Window, () => void>>();
let active: Window | null = null;

/** The window last clicked or typed in; the main window when that one is gone. */
export function activeWindow(): Window {
	return active && extra.has(active) && !active.closed ? active : window;
}

/** Runs `install` for every window there is and every one that opens, and what it returned when that window goes. */
export function eachWindow(install: (win: Window) => () => void): () => void {
	const undo = new Map<Window, () => void>();
	installers.set(install, undo);
	for (const win of [window, ...extra]) undo.set(win, install(win));
	return () => {
		installers.delete(install);
		for (const stop of undo.values()) stop();
	};
}

const USED = ["pointerdown", "mousedown", "keydown", "contextmenu", "focus"] as const;

/** A panel's window opened; the returned function takes it off the list again. */
export function addWindow(win: Window): () => void {
	extra.add(win);
	// "focus" also comes from code focusing a field in a window the user is not in: only the window with the real focus counts.
	const real = (event: Event, page: Document): boolean => event.type !== "focus" || page.hasFocus();
	const used = (event: Event): void => {
		if (real(event, win.document)) active = win;
	};
	const back = (event: Event): void => {
		if (real(event, document)) active = null;
	};
	// On the window's capture phase, so a menu opened by the same click already knows where it is.
	for (const type of USED) {
		win.addEventListener(type, used, true);
		window.addEventListener(type, back, true);
	}
	for (const [install, undo] of installers) undo.set(win, install(win));
	return () => {
		if (!extra.delete(win)) return;
		for (const type of USED) {
			win.removeEventListener(type, used, true);
			window.removeEventListener(type, back, true);
		}
		if (active === win) active = null;
		for (const undo of installers.values()) {
			undo.get(win)?.();
			undo.delete(win);
		}
	};
}

/** An event's target as an element. Not `instanceof`: another window's elements are another window's `Element`. */
export function elementOf(target: EventTarget | null | undefined): Element | null {
	return (target as Node | null | undefined)?.nodeType === 1 ? (target as Element) : null;
}

/** Whether an element is a one-line or many-line text box, in whichever window. */
export const isTextBox = (element: Element | null): element is HTMLInputElement | HTMLTextAreaElement => element?.tagName === "INPUT" || element?.tagName === "TEXTAREA";

/** window.confirm in the window being used, not behind it on another screen. */
export const confirmHere = (message: string): boolean => activeWindow().confirm(message);

/** A page may use the clipboard only while its own window is focused. */
export const clipboardHere = (): Clipboard => activeWindow().navigator.clipboard;
