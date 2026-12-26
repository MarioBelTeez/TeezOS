/** The way between two characters: a shallow arc, one for each direction, so a task and a result that pass each other do not collide. */

export type Point = { readonly x: number; readonly y: number };
export type Curve = { readonly from: Point; readonly bend: Point; readonly to: Point };

/** How far the arc leaves the straight line, as a share of its length, and at most (art pixels). */
const BOW = 0.16;
const MAX_BOW = 30;

export function curveBetween(from: Point, to: Point): Curve {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const length = Math.hypot(dx, dy);
	if (length === 0) return { from, bend: from, to };
	// Always to the left of the direction of travel, which is the other side on the way back.
	const bow = Math.min(length * BOW, MAX_BOW) * 2;
	return { from, bend: { x: (from.x + to.x) / 2 + (dy / length) * bow, y: (from.y + to.y) / 2 - (dx / length) * bow }, to };
}

export function pointOn({ from, bend, to }: Curve, t: number): Point {
	const u = 1 - t;
	return { x: u * u * from.x + 2 * u * t * bend.x + t * t * to.x, y: u * u * from.y + 2 * u * t * bend.y + t * t * to.y };
}

const SAMPLES = 16;

export function lengthOfCurve(curve: Curve): number {
	let length = 0;
	let last = curve.from;
	for (let i = 1; i <= SAMPLES; i += 1) {
		const next = pointOn(curve, i / SAMPLES);
		length += Math.hypot(next.x - last.x, next.y - last.y);
		last = next;
	}
	return length;
}

const FLIGHT_BASE_MS = 380;
const FLIGHT_MS_PER_PIXEL = 3;
const MAX_FLIGHT_MS = 1150;

/** How long a parcel is under way: long enough to follow with the eye, short enough not to lag behind the work. */
export const flightMs = (length: number): number => Math.min(MAX_FLIGHT_MS, FLIGHT_BASE_MS + length * FLIGHT_MS_PER_PIXEL);
