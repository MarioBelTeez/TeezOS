import { create } from "zustand";
import type { PanelKind } from "../../shared/desks.ts";
import { useUi } from "../state/ui.ts";
import { addWindow } from "./windows.ts";
import { mirrorStyles } from "./mirror-styles.ts";

/**
 * Where each panel is drawn. A panel's content lives in an element of its own
 * that is moved, never rebuilt: from its place on the desk to a window of its
 * own and back, with everything typed, scrolled and running in it. This file
 * knows the elements and windows; popouts.ts and dock-actions.ts decide.
 */

export type PanelWindowParts = {
	readonly win: Window & typeof globalThis;
	/** The strip along the top, with the panel's name. */
	readonly bar: HTMLElement;
	readonly content: HTMLElement;
	readonly close: () => void;
};

type Places = {
	/** The panel's place on the open desk. */
	readonly slots: Readonly<Partial<Record<PanelKind, HTMLElement>>>;
	/** The panels in their own window. */
	readonly popped: Readonly<Partial<Record<PanelKind, PanelWindowParts>>>;
	/** Back from a window, until the desk has made a place. */
	readonly parked: readonly PanelKind[];
	/** Goes up when a panel starts afresh (a desk opened), so its content is rebuilt then and only then. */
	readonly rounds: Readonly<Partial<Record<PanelKind, number>>>;
};

export const usePlaces = create<Places>(() => ({ slots: {}, popped: {}, parked: [], rounds: {} }));

export const isPopped = (panel: PanelKind): boolean => usePlaces.getState().popped[panel] !== undefined;
export const poppedPanels = (): PanelKind[] => Object.keys(usePlaces.getState().popped) as PanelKind[];

const hosts = new Map<PanelKind, HTMLDivElement>();
let shelf: HTMLDivElement | null = null;

export function hostOf(panel: PanelKind): HTMLDivElement {
	let host = hosts.get(panel);
	if (!host) {
		host = document.createElement("div");
		host.className = "h-full min-h-0 w-full min-w-0";
		hosts.set(panel, host);
	}
	return host;
}

function parkingShelf(): HTMLDivElement {
	if (!shelf) {
		shelf = document.createElement("div");
		shelf.style.cssText = "position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1";
		document.body.append(shelf);
	}
	return shelf;
}

/** Puts a panel's content where it belongs now. Moving an element resets what is scrolled in it: put that back. */
function place(panel: PanelKind): void {
	const { slots, popped } = usePlaces.getState();
	const host = hostOf(panel);
	const target = popped[panel]?.content ?? slots[panel] ?? parkingShelf();
	if (host.parentElement === target) return;
	const scrolled = [...host.querySelectorAll("*")].filter((el) => el.scrollTop !== 0 || el.scrollLeft !== 0).map((el) => ({ el, top: el.scrollTop, left: el.scrollLeft }));
	target.append(host);
	for (const { el, top, left } of scrolled) el.scrollTo({ top, left, behavior: "instant" });
}

const without = <T extends object>(record: T, key: keyof T): T => {
	const { [key]: _gone, ...rest } = record;
	return rest as T;
};

/** The desk made a place for a panel. */
export function registerSlot(panel: PanelKind, element: HTMLElement): void {
	const { slots, popped, parked, rounds } = usePlaces.getState();
	const continues = popped[panel] !== undefined || parked.includes(panel);
	usePlaces.setState({
		slots: { ...slots, [panel]: element },
		parked: parked.filter((other) => other !== panel),
		...(continues ? {} : { rounds: { ...rounds, [panel]: (rounds[panel] ?? 0) + 1 } }),
	});
	place(panel);
}

export function unregisterSlot(panel: PanelKind, element: HTMLElement): void {
	const { slots } = usePlaces.getState();
	if (slots[panel] === element) usePlaces.setState({ slots: without(slots, panel) });
}

/** Off the shelf: the desk made no place for it after all, so it is closed. */
export function unpark(panel: PanelKind): void {
	usePlaces.setState((s) => ({ parked: s.parked.filter((other) => other !== panel) }));
}

const LOAD_MS = 5_000;
/** The longest a new window waits for the old one of the same panel. */
const CLOSE_MS = 2_000;
/** Fonts and stylesheets from the disk take milliseconds; never wait longer than this for them. */
const STYLE_MS = 1_500;
const FONTS = ['400 13px "DM Mono"', '500 13px "DM Mono"', '400 14px "Barlow Condensed"', '600 14px "Barlow Condensed"', '400 18px "Bebas Neue"'];

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function loaded(win: Window, url: string): Promise<boolean> {
	const until = Date.now() + LOAD_MS;
	while (Date.now() < until) {
		if (win.closed) return false;
		// Its first, empty document is replaced by ours; only ours counts.
		if (win.location.href === new URL(url).href && win.document.readyState === "complete") return true;
		await wait(15);
	}
	return false;
}

/** Windows on their way out. The same panel's next one waits, or the end of the old would close the new. */
const closing = new Map<PanelKind, Promise<void>>();
/** Asking for a window and opening it, one panel at a time: the main process lets through only the last one asked for. */
let turn: Promise<unknown> = Promise.resolve();

type Opened = { readonly url: string; readonly win: Window & typeof globalThis };

function askAndOpen(panel: PanelKind, restoring: boolean): Promise<Opened | null> {
	const next = turn.then(async () => {
		await closing.get(panel);
		const ticket = await window.teez.popouts.prepare(panel, restoring);
		if (!ticket) return null;
		const win = window.open(ticket.url, ticket.name) as (Window & typeof globalThis) | null;
		return win && { url: ticket.url, win };
	});
	turn = next.catch(() => undefined);
	return next;
}

/** Opens the panel's window and dresses it like this one; null when it could not. */
export async function openPanelWindow(panel: PanelKind, title: string, restoring: boolean): Promise<PanelWindowParts | null> {
	const opened = await askAndOpen(panel, restoring);
	if (!opened) return null;
	const { win, url } = opened;
	if (!(await loaded(win, url))) {
		window.teez.popouts.done(panel);
		return null;
	}
	win.document.title = `${title} - TeezOS`;
	const styles = mirrorStyles(win);
	const fonts = styles.loaded.then(() => Promise.all(FONTS.map((font) => win.document.fonts.load(font)))).catch(() => undefined);
	await Promise.race([fonts, wait(STYLE_MS)]);
	const root = win.document.getElementById("root");
	if (win.closed || !root) {
		styles.stop();
		window.teez.popouts.done(panel);
		return null;
	}
	root.className = "flex flex-col text-text";
	const bar = win.document.createElement("div");
	const content = win.document.createElement("div");
	content.className = "relative min-h-0 flex-1";
	root.append(bar, content);
	const forget = addWindow(win);
	return {
		win,
		bar,
		content,
		close: () => {
			forget();
			styles.stop();
			// Whatever was still waiting for this window's next frame (the terminal's drawing) gets it before the window goes.
			const frames = new Promise<void>((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
			const gone = Promise.race([frames, wait(250)]).then(async () => {
				window.teez.popouts.done(panel);
				// Until it is really gone, opening the same name would hand back this one.
				for (let waited = 0; !win.closed && waited < CLOSE_MS; waited += 15) await wait(15);
				if (closing.get(panel) === gone) closing.delete(panel);
			});
			closing.set(panel, gone);
		},
	};
}

/** The panel's content moves into its window. */
export function enterWindow(panel: PanelKind, parts: PanelWindowParts): void {
	usePlaces.setState((s) => ({ popped: { ...s.popped, [panel]: parts } }));
	place(panel);
	window.teez.popouts.ready(panel);
}

/** The panel's content leaves its window, which then closes. `keep` holds on to it until the desk has a place. */
export function leaveWindow(panel: PanelKind, keep: boolean): void {
	const { popped, parked, slots } = usePlaces.getState();
	const parts = popped[panel];
	if (!parts) return;
	const ui = useUi.getState();
	if (ui.menu?.win === parts.win) ui.closeMenu();
	if (ui.paletteWin === parts.win) ui.closePalette();
	usePlaces.setState({ popped: without(popped, panel), parked: keep && !slots[panel] ? [...parked, panel] : parked });
	place(panel);
	parts.close();
}
