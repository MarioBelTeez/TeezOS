import { create } from "zustand";
import type { InsertMode } from "../chat/draft.ts";
import type { PastedImage } from "../chat/pasted-images.ts";
import type { SettingsPageId } from "../views/settings/nav.ts";
import { activeWindow } from "../shell/windows.ts";

/** A document, SVG, HTML mockup, image, or 3D model sent to the Canvas Viewer. */
export type CanvasDocument = {
	readonly title: string;
	/** "scene3d" is the JSON an AI writes; "model" is a file, and its bytes are in `bytes`. */
	readonly kind: "markdown" | "svg" | "html" | "image" | "scene3d" | "model";
	readonly content: string;
	readonly bytes?: Uint8Array;
	readonly sourcePath?: string;
	readonly nonce: number;
};

/** What the window is showing right now. Not persisted: it is cheap to rebuild. */

/** The desk (every panel lives there) or the Settings page over it. */
export type View = "desk" | "settings";

export type MenuItem =
	| {
			readonly label: string;
			readonly onSelect: () => void;
			readonly danger?: boolean;
			readonly hint?: string;
			/** Shown but not clickable, e.g. a model this machine does not have. */
			readonly disabled?: boolean;
	  }
	/** A rule between groups; with a label it heads the group below it. */
	| { readonly separator: true; readonly label?: string };

/** A menu or popover of the chat composer; the pickers open themselves when theirs is set. */
export type ComposerMenu = "model" | "mode" | "effort" | "commands" | "btw" | "context";

export type Toast = {
	readonly id: number;
	readonly text: string;
	readonly tone: "info" | "error" | "success";
	/** The window it is shown in: the one being used when it came up. */
	readonly win: Window;
};

type UiState = {
	readonly view: View;
	/** Goes up each time a view is asked for, also when it was already in front: its window may not be. */
	readonly viewAsked: number;
	/** The Settings section last shown; Settings reopens on it. */
	readonly settingsPage: SettingsPageId;
	/** Settings in front, on a section (else the last one). */
	readonly openSettings: (page?: SettingsPageId) => void;
	readonly palette: "closed" | "commands" | "files";
	/** The window the palette was opened in: the main one, or a panel's own. */
	readonly paletteWin: Window | null;
	/** `anchorTop`: the top of the button that opened it, where the menu flips to when it would overflow below. `win`: the window it was opened in. */
	readonly menu: { readonly x: number; readonly y: number; readonly anchorTop?: number; readonly items: readonly MenuItem[]; readonly win: Window } | null;
	readonly toasts: readonly Toast[];
	/** A modal dialog over the window (e.g. "skill-review"); the browser page hides while one is open. */
	readonly dialog: string | null;
	readonly setDialog: (dialog: string | null) => void;
	/** Text the chat composer should take in, e.g. "@src/main/index.ts". */
	readonly composerInsert: { readonly text: string; readonly mode: InsertMode; readonly nonce: number } | null;
	/** An image (e.g. from the Sketchpad) to attach into the active chat composer. */
	readonly composerImageInsert: { readonly image: PastedImage; readonly caption?: string; readonly nonce: number } | null;
	/** Forces the given chat to scroll to its newest message (e.g. after clicking a desktop notification). */
	readonly chatScrollToBottom: { readonly chatId: string; readonly nonce: number } | null;
	/** Active document/diagram loaded into the Canvas Viewer. */
	readonly canvasDoc: CanvasDocument | null;
	/** Which tab of the Canvas panel is open. */
	readonly canvasTab: "sketchpad" | "viewer";
	/** Optional background data URL stamped into the Sketchpad for annotation. */
	readonly sketchBackground: { readonly dataUrl: string; readonly nonce: number } | null;
	/** Which of the composer's menus is open. One at a time. */
	readonly composerMenu: ComposerMenu | null;
	readonly setComposerMenu: (menu: ComposerMenu | null) => void;
	/** A run to show when Automations opens (from a desktop notification). */
	readonly pendingRun: string | null;
	readonly setPendingRun: (runId: string | null) => void;
	readonly setView: (view: View) => void;
	readonly openPalette: (mode: "commands" | "files") => void;
	readonly closePalette: () => void;
	readonly openMenu: (x: number, y: number, items: readonly MenuItem[], anchorTop?: number) => void;
	readonly closeMenu: () => void;
	readonly toast: (text: string, tone?: Toast["tone"]) => void;
	readonly dismissToast: (id: number) => void;
	/** `prefill` puts the text before the draft (a hand-over); the default appends (a mention). */
	readonly insertIntoComposer: (text: string, options?: { readonly mode?: InsertMode }) => void;
	readonly consumeComposerInsert: () => void;
	readonly insertImageIntoComposer: (image: PastedImage, caption?: string) => void;
	readonly consumeComposerImageInsert: () => void;
	readonly requestChatScrollToBottom: (chatId: string) => void;
	readonly openInCanvasViewer: (doc: Omit<CanvasDocument, "nonce">) => void;
	readonly setCanvasTab: (tab: "sketchpad" | "viewer") => void;
	readonly annotateInSketchpad: (dataUrl: string) => void;
	readonly consumeSketchBackground: () => void;
};

let toastId = 0;

export const useUi = create<UiState>((set, get) => ({
	view: "desk",
	viewAsked: 0,
	settingsPage: "general",
	openSettings: (page) => set({ view: "settings", viewAsked: get().viewAsked + 1, settingsPage: page ?? get().settingsPage }),
	palette: "closed",
	paletteWin: null,
	menu: null,
	toasts: [],
	dialog: null,
	setDialog: (dialog) => set({ dialog }),
	composerInsert: null,
	composerImageInsert: null,
	chatScrollToBottom: null,
	canvasDoc: null,
	canvasTab: "sketchpad",
	sketchBackground: null,
	composerMenu: null,
	setComposerMenu: (composerMenu) => set({ composerMenu }),
	pendingRun: null,
	setPendingRun: (pendingRun) => set({ pendingRun }),
	setView: (view) => set({ view, viewAsked: get().viewAsked + 1 }),
	openPalette: (palette) => set({ palette, paletteWin: activeWindow() }),
	closePalette: () => set({ palette: "closed", paletteWin: null }),
	openMenu: (x, y, items, anchorTop) => set({ menu: { x, y, items, win: activeWindow(), ...(anchorTop === undefined ? {} : { anchorTop }) } }),
	closeMenu: () => set({ menu: null }),
	toast: (text, tone = "info") => {
		toastId += 1;
		const id = toastId;
		set({ toasts: [...get().toasts, { id, text, tone, win: activeWindow() }] });
		setTimeout(() => get().dismissToast(id), tone === "error" ? 7000 : 3500);
	},
	dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
	insertIntoComposer: (text, options) =>
		set({ composerInsert: { text, mode: options?.mode ?? "append", nonce: (get().composerInsert?.nonce ?? 0) + 1 } }),
	consumeComposerInsert: () => set({ composerInsert: null }),
	insertImageIntoComposer: (image, caption) =>
		set({
			composerImageInsert: {
				image,
				...(caption !== undefined ? { caption } : {}),
				nonce: (get().composerImageInsert?.nonce ?? 0) + 1,
			},
		}),
	consumeComposerImageInsert: () => set({ composerImageInsert: null }),
	requestChatScrollToBottom: (chatId) =>
		set({ chatScrollToBottom: { chatId, nonce: (get().chatScrollToBottom?.nonce ?? 0) + 1 } }),
	openInCanvasViewer: (doc) =>
		set({
			canvasTab: "viewer",
			canvasDoc: { ...doc, nonce: (get().canvasDoc?.nonce ?? 0) + 1 },
		}),
	setCanvasTab: (canvasTab) => set({ canvasTab }),
	annotateInSketchpad: (dataUrl) =>
		set({
			canvasTab: "sketchpad",
			sketchBackground: { dataUrl, nonce: (get().sketchBackground?.nonce ?? 0) + 1 },
		}),
	consumeSketchBackground: () => set({ sketchBackground: null }),
}));

/** What is open over the main window: a menu, palette or toast in a panel's own window covers nothing here. */
export function overMainWindow(ui: UiState): UiState {
	return {
		...ui,
		menu: ui.menu?.win === window ? ui.menu : null,
		composerMenu: activeWindow() === window ? ui.composerMenu : null,
		palette: ui.paletteWin === null || ui.paletteWin === window ? ui.palette : "closed",
		toasts: ui.toasts.filter((toast) => toast.win === window || toast.win.closed),
	};
}
