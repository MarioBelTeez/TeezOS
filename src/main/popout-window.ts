import type { PanelKind } from "../shared/desks.ts";
import { POPOUT_KINDS, popoutKindOf } from "../shared/popouts.ts";

/**
 * The decisions behind a panel's own window, without Electron: which
 * window.open is ours, where the window goes, what is remembered. See
 * popouts.ts for the windows themselves.
 */

/** One window the main window's page asked for over the bridge, good for one window.open within a few seconds. */
export type PopoutTicket = { readonly panel: PanelKind; readonly url: string; readonly expiresAt: number };

export const TICKET_MS = 5_000;

const sameUrl = (a: string, b: string): boolean => {
	try {
		return new URL(a).href === new URL(b).href;
	} catch {
		return false;
	}
};

/**
 * Whether a window.open is a panel's window. Everything else stays refused, so
 * a link in a chat, a note or a page can never open a window in the app. All of
 * it must hold: the page asked for this panel over the bridge first (a frame in
 * the page has no bridge), the exact blank page, and that panel's frame name.
 */
export function popoutAllowed(request: { readonly url: string; readonly frameName: string }, ticket: PopoutTicket | null, now: number): PanelKind | null {
	if (!ticket || now > ticket.expiresAt) return null;
	const panel = popoutKindOf(request.frameName);
	if (panel === null || panel !== ticket.panel) return null;
	return sameUrl(request.url, ticket.url) ? panel : null;
}

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

const overlap = (a: Box, b: Box): { readonly x: number; readonly y: number } => ({
	x: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
	y: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});

/** Enough of the window on a connected screen to grab it. */
export function isOnScreen(bounds: Box, workAreas: readonly Box[]): boolean {
	return workAreas.some((area) => {
		const shared = overlap(bounds, area);
		return shared.x > 120 && shared.y > 80;
	});
}

export const MIN_POPOUT = { width: 360, height: 260 } as const;
const DEFAULT_POPOUT = { width: 900, height: 700 } as const;

/** The screen showing most of a window; the first one when none does. */
function screenOf(bounds: Box, workAreas: readonly Box[]): Box | undefined {
	const shared = (area: Box): number => {
		const { x, y } = overlap(bounds, area);
		return Math.max(0, x) * Math.max(0, y);
	};
	return [...workAreas].sort((a, b) => shared(b) - shared(a))[0];
}

/**
 * Where a panel's window opens. Reopened at a start: exactly where it was, if
 * that is still on a screen. Moved out by hand: on a screen other than the main
 * window's when there is one (its last place there, else centred), else its last
 * place, else a step in from the main window.
 */
export function popoutBounds({ saved, restoring, main, workAreas }: { readonly saved: Box | null; readonly restoring: boolean; readonly main: Box; readonly workAreas: readonly Box[] }): Box {
	const usable = saved && isOnScreen(saved, workAreas) ? saved : null;
	const mainScreen = screenOf(main, workAreas);
	const other = workAreas.find((area) => area !== mainScreen);
	if (usable && (restoring || !other || screenOf(usable, workAreas) !== mainScreen)) return usable;
	const area = other ?? mainScreen;
	if (!area) return { x: main.x + 40, y: main.y + 40, ...DEFAULT_POPOUT };
	const width = Math.min(saved?.width ?? DEFAULT_POPOUT.width, area.width);
	const height = Math.min(saved?.height ?? DEFAULT_POPOUT.height, area.height);
	if (other) return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
	const within = (at: number, size: number, from: number, room: number): number => Math.max(from, Math.min(at, from + room - size));
	return { x: within(main.x + 60, width, area.x, area.width), y: within(main.y + 60, height, area.y, area.height), width, height };
}

/** What is kept between runs: each panel's last window, and which were open. */
export type PopoutPlace = { readonly bounds: Box; readonly maximized: boolean };
export type PopoutState = { readonly places: Readonly<Partial<Record<PanelKind, PopoutPlace>>>; readonly open: readonly PanelKind[] };

export const NO_POPOUTS: PopoutState = { places: {}, open: [] };

/** The file's content, checked field by field; anything unreadable is dropped. */
export function parsePopoutState(raw: unknown): PopoutState {
	if (typeof raw !== "object" || raw === null) return NO_POPOUTS;
	const { places, open } = raw as { readonly places?: unknown; readonly open?: unknown };
	const kept: Partial<Record<PanelKind, PopoutPlace>> = {};
	for (const panel of POPOUT_KINDS) {
		const place = (places as Record<string, unknown> | null | undefined)?.[panel] as { readonly bounds?: Partial<Box> | null; readonly maximized?: unknown } | null | undefined;
		const b = place?.bounds;
		if (!b || ![b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
		const { x, y, width, height } = b as Box;
		if (width < MIN_POPOUT.width || height < MIN_POPOUT.height) continue;
		kept[panel] = { bounds: { x, y, width, height }, maximized: place?.maximized === true };
	}
	return { places: kept, open: Array.isArray(open) ? POPOUT_KINDS.filter((panel) => open.includes(panel)) : [] };
}
