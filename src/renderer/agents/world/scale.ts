import { arrangeRow, arrangeTeam, type Arrangement, type Place, type Sizes, type Spots } from "./layout.ts";

/**
 * How large the world is drawn. One art pixel is a whole number of the
 * screen's own pixels, at any display scale, or the drawings would blur: at
 * 150 % that is 2, 3 or 4 of them, never 3.5. The largest size at which the
 * whole team fits the panel wins.
 */

export type Fit = {
	/** Screen pixels to one art pixel, always whole. */
	readonly pixels: number;
	/** CSS pixels to one art pixel: what the names are placed by. */
	readonly unit: number;
	readonly arrangement: Arrangement;
	readonly labels: Labels;
	/** From between the feet to the top of the head, in art pixels. */
	readonly up: { readonly root: number; readonly agent: number };
};

/** The room for names, in CSS pixels. */
export type Labels = { readonly compact: boolean; readonly width: number; readonly height: number; readonly rootWidth: number; readonly rootHeight: number };
const SMALL: Labels = { compact: true, width: 104, height: 46, rootWidth: 132, rootHeight: 48 };
const LARGE: Labels = { compact: false, width: 150, height: 52, rootWidth: 240, rootHeight: 60 };

/** Under this width the names are smaller. */
export const COMPACT_BELOW = 560;
const UP = { root: 63, agent: 47 };
const AGENT_BODY = 48;
const ROOT_BODY = 64;
const GAP = 4;
/** Smaller than this (CSS pixels to an art pixel) and the faces can't be read. */
const MIN_UNIT = 1.3;
/** With how much space round the chat to try, the best first. */
const ROOMS = [1, 0.6, 0.25, 0];

export function labelsFor(width: number): Labels {
	return width < COMPACT_BELOW ? SMALL : LARGE;
}

/** The sizes to try, in screen pixels to an art pixel, the largest first. */
export function pixelSteps(width: number, ratio: number): readonly number[] {
	const largest = width < 1000 ? 2 : width < 1700 ? 2.4 : 3;
	const least = Math.max(1, Math.ceil(MIN_UNIT * ratio - 0.01));
	const most = Math.max(least, Math.floor(largest * ratio + 0.01));
	return Array.from({ length: most - least + 1 }, (_, index) => most - index);
}

function sizesAt(labels: Labels, unit: number): Sizes {
	const across = (css: number): number => Math.ceil(css / unit);
	return {
		root: { width: Math.max(ROOT_BODY, across(labels.rootWidth)), up: UP.root, down: across(labels.rootHeight) },
		agent: { width: Math.max(AGENT_BODY, across(labels.width)), up: UP.agent, down: across(labels.height) },
		gap: GAP,
	};
}

/** Where everyone stood, in art pixels of another size. */
const spotsAt = ({ arrangement, unit: old }: Fit, unit: number): Spots => new Map([...arrangement.spots].map(([id, { x, y }]) => [id, { x: (x * old) / unit, y: (y * old) / unit }]));

/**
 * Puts an arrangement in the middle of a stage at least `least` high. A stage
 * that keeps its height keeps everyone's places too when someone joins.
 */
function onStage(arrangement: Arrangement, least: number): Arrangement {
	const spare = Math.max(0, Math.floor(least) - arrangement.height);
	const down = Math.floor(spare / 2);
	return { ...arrangement, height: arrangement.height + spare, spots: new Map([...arrangement.spots].map(([id, { x, y }]) => [id, { x, y: y + down }])) };
}

/** `width` and `height` are the panel's, in CSS pixels, and `least` is how high the stage is even when nobody needs it; `ratio` is the display's (window.devicePixelRatio); `last` is the fit this one follows. */
export function fitTeam(places: readonly Place[], width: number, height: number, least: number, ratio: number, last: Fit | null): Fit {
	const labels = labelsFor(width);
	const steps = pixelSteps(width, ratio);
	let tightest: Fit | null = null;
	// Small names that fit are better than large ones to scroll to.
	for (const names of labels.compact ? [labels] : [labels, SMALL]) {
		for (const pixels of steps) {
			const unit = pixels / ratio;
			for (const room of ROOMS) {
				const arrangement = arrangeTeam(places, Math.floor(width / unit), sizesAt(names, unit), room, last && spotsAt(last, unit));
				const fit: Fit = { pixels, unit, arrangement: onStage(arrangement, least / unit), labels: names, up: UP };
				if (arrangement.height * unit <= height) return fit;
				if (names === labels) tightest = fit;
			}
		}
	}
	return tightest ?? { pixels: 1, unit: 1 / ratio, arrangement: { width: 0, height: 0, spots: new Map() }, labels, up: UP };
}

export function fitRow(ids: readonly string[], width: number, ratio: number): Fit {
	const labels = labelsFor(width);
	// Nobody leads here, so nobody is drawn at the largest size.
	const pixels = pixelSteps(Math.min(width, 999), ratio)[0] ?? 1;
	const unit = pixels / ratio;
	return { pixels, unit, arrangement: arrangeRow(ids, Math.floor(width / unit), sizesAt(labels, unit)), labels, up: UP };
}
