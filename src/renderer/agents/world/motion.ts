/**
 * How a body moves: short gestures as a handful of key positions, in art
 * pixels and milliseconds. Each one winds up before it acts and swings a
 * little past its end, and the renderer rounds the result to whole pixels, so
 * a squash takes rows of pixels away and never smears them.
 */

/** x and lean count towards the side the gesture goes to; y is down; tall adds rows of pixels, and width makes up for them. */
type Key = readonly [at: number, x: number, y: number, tall: number, lean: number];

const MOVES = {
	/** Handing something over: lean back, throw, settle. The parcel leaves at RELEASE_MS. */
	launch: [
		[0, 0, 0, 0, 0],
		[150, -2, 0, -4, -2],
		[230, -2, 0, -5, -3],
		[320, 3, -1, 3, 3],
		[470, 1, 0, -1, 2],
		[640, 0, 0, 0, 0],
	],
	/** Getting something: knocked back by it, up in a small bounce, landing soft. */
	catch: [
		[0, 0, 0, 0, 0],
		[60, 2, 0, -4, 2],
		[210, 1, -6, 3, 0],
		[330, 0, 0, -3, 0],
		[420, 0, 0, 1, 0],
		[500, 0, 0, 0, 0],
	],
	hop: [
		[0, 0, 0, 0, 0],
		[90, 0, 0, -3, 0],
		[220, 0, -5, 2, 0],
		[340, 0, 0, -2, 0],
		[430, 0, 0, 0, 0],
	],
	/** The drawings jump by themselves; this only adds the push. */
	cheer: [
		[0, 0, 0, 0, 0],
		[110, 0, 0, -4, 0],
		[260, 0, -2, 1, 0],
		[400, 0, 0, -3, 0],
		[520, 0, -1, 1, 0],
		[640, 0, 0, -2, 0],
		[760, 0, 0, 0, 0],
	],
	shake: [
		[0, 0, 0, 0, 0],
		[60, -3, 0, 1, -1],
		[130, 3, 0, 0, 1],
		[200, -2, 0, 0, -1],
		[270, 2, 0, -1, 1],
		[400, 0, 0, -3, 0],
		[620, 0, 0, 0, 0],
	],
	/** One more step in the log: a nod over the work. */
	tap: [
		[0, 0, 0, 0, 0],
		[70, 0, 0, -2, 0],
		[160, 0, 0, 1, 0],
		[230, 0, 0, 0, 0],
	],
	/** Rising out of the ground. */
	arrive: [
		[0, 0, 0, -44, 0],
		[180, 0, -4, 5, 0],
		[300, 0, 0, -5, 0],
		[400, 0, 0, 2, 0],
		[480, 0, 0, 0, 0],
	],
	leave: [
		[0, 0, 0, 0, 0],
		[120, 0, -2, 4, 0],
		[340, 0, 0, -44, 0],
		[360, 0, 0, -44, 0],
	],
	/** Small things to do while nothing happens. */
	peek: [
		[0, 0, 0, 0, 0],
		[160, 1, 0, 0, 2],
		[900, 1, 0, 0, 2],
		[1060, 0, 0, 0, 0],
	],
	stretch: [
		[0, 0, 0, 0, 0],
		[200, 0, 0, -2, 0],
		[420, 0, -1, 3, 0],
		[800, 0, -1, 3, 0],
		[960, 0, 0, -1, 0],
		[1080, 0, 0, 0, 0],
	],
	/** Taking everything in, holding it, and letting it out: the wave leaves at SWELL_PEAK_MS. */
	swell: [
		[0, 0, 0, 0, 0],
		[700, 0, 0, -3, 0],
		[1050, 0, 1, -6, 0],
		[1200, 0, -5, 6, 0],
		[1330, 0, -3, 2, 0],
		[1500, 0, 0, -3, 0],
		[1640, 0, 0, 1, 0],
		[1740, 0, 0, 0, 0],
	],
} as const satisfies Readonly<Record<string, readonly Key[]>>;

export type MoveName = keyof typeof MOVES;
export type Move = { readonly name: MoveName; readonly from: number; readonly side: -1 | 1 };
export type Offset = { readonly x: number; readonly y: number; readonly tall: number; readonly lean: number };

export const RELEASE_MS = 270;
export const SWELL_PEAK_MS = 1130;
export const NO_OFFSET: Offset = { x: 0, y: 0, tall: 0, lean: 0 };

const keysOf = (name: MoveName): readonly Key[] => MOVES[name];
export const lengthOf = (name: MoveName): number => keysOf(name).at(-1)?.[0] ?? 0;

/** Slow at both ends; the same curve the names glide along in CSS (cubic-bezier(0.65, 0, 0.35, 1)). */
export function ease(t: number): number {
	const x = Math.min(1, Math.max(0, t));
	return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Where a gesture has the body at `now`; null once it is over. */
export function offsetAt(move: Move, now: number): Offset | null {
	const keys = keysOf(move.name);
	const at = now - move.from;
	if (at < 0) return NO_OFFSET;
	const next = keys.findIndex((key) => key[0] > at);
	const to = keys[next];
	const from = keys[next - 1];
	if (!to || !from) return null;
	const t = (at - from[0]) / (to[0] - from[0]);
	// Half a cosine between two keys: each is a moment of rest, as in drawn key frames.
	const k = (1 - Math.cos(Math.PI * t)) / 2;
	const mix = (index: 1 | 2 | 3 | 4): number => from[index] + (to[index] - from[index]) * k;
	return { x: mix(1) * move.side, y: mix(2), tall: mix(3), lean: mix(4) * move.side };
}

/** A repeatable random number source (mulberry32), so a test and a demo play out the same way each time. */
export function randomFrom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

/** The same number for the same id, always: gives everyone a rhythm and a shade of their own. */
export function hashOf(id: string): number {
	let hash = 2_166_136_261;
	for (let i = 0; i < id.length; i += 1) hash = Math.imul(hash ^ id.charCodeAt(i), 16_777_619);
	return hash >>> 0;
}
