/**
 * How tall the app shell is, and whether the keyboard is up.
 *
 * Installed to the Home Screen with `viewport-fit=cover` and a translucent
 * status bar, iOS draws the app over the whole screen but can report the
 * viewport shorter than that: `visualViewport.height` and `innerHeight` come
 * back short by about the status bar's height (WebKit bug 218983 and its kin).
 * A shell sized from them stops early and leaves a black band under the tab
 * bar. So with the keyboard down an installed app fills the screen itself;
 * only with the keyboard up does the shell follow the visual viewport, so the
 * composer rides above the keyboard. The keyboard only counts as up while a
 * text field has focus: after it closes iOS can leave the viewport stuck at
 * the shrunken height, which would otherwise keep the shell short.
 */

export type ViewportSample = {
	readonly visualHeight: number;
	readonly innerHeight: number;
	readonly innerWidth: number;
	readonly screenWidth: number;
	readonly screenHeight: number;
	/** Opened from the Home Screen (display-mode standalone, or navigator.standalone). */
	readonly standalone: boolean;
	readonly landscape: boolean;
	/** A text field has focus: the only time the keyboard can be up. */
	readonly typing: boolean;
};

/** `height`: the shell's height in px, or null to leave it to CSS (100dvh). */
export type ShellLayout = { readonly height: number | null; readonly keyboard: boolean };

/** A window narrower than the screen by more than this is not full screen (iPad split view, Stage Manager): its height is its own. */
const WIDTH_SLACK = 2;
const KEYBOARD_SHARE = 0.8;

export function shellLayout(sample: ViewportSample): ShellLayout {
	const { visualHeight, innerHeight, standalone, typing } = sample;
	const reported = Math.max(visualHeight, innerHeight);
	let full = innerHeight;
	if (standalone) {
		// iOS keeps screen.width/height in portrait terms whatever the orientation.
		const long = Math.max(sample.screenWidth, sample.screenHeight);
		const short = Math.min(sample.screenWidth, sample.screenHeight);
		const fullWidth = Math.abs(sample.innerWidth - (sample.landscape ? long : short)) <= WIDTH_SLACK;
		const screen = sample.landscape ? short : long;
		full = fullWidth && screen >= reported ? screen : reported;
	}
	const keyboard = typing && visualHeight < full * KEYBOARD_SHARE;
	if (keyboard) return { height: Math.round(visualHeight), keyboard };
	return { height: standalone ? Math.round(full) : null, keyboard };
}

/** True when the focused element takes typing (so the keyboard may be up). */
export function isTyping(element: Element | null): boolean {
	if (!element) return false;
	const tag = element.tagName;
	if (tag === "TEXTAREA" || tag === "SELECT") return true;
	if (tag === "INPUT") {
		const type = (element as HTMLInputElement).type;
		return !["button", "checkbox", "radio", "file", "submit", "reset", "range", "color", "image"].includes(type);
	}
	return (element as HTMLElement).isContentEditable === true;
}
