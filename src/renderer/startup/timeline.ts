/**
 * Time and easing for the startup animations. Everything on screen is a pure
 * function of the seconds since the start, so any moment can be drawn on its
 * own, a slow computer skips frames instead of running late, and the sound
 * (made from the same cue times) stays with the picture.
 */

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** 0 before `from`, 1 after `to`, straight in between. */
export const span = (t: number, from: number, to: number): number => clamp01((t - from) / (to - from));

/** The same with a soft start and a soft end. */
export const smooth = (t: number, from: number, to: number): number => {
	const k = span(t, from, to);
	return k * k * k * (k * (k * 6 - 15) + 10);
};

export const easeIn = (k: number, power = 3): number => clamp01(k) ** power;
export const easeOut = (k: number, power = 3): number => 1 - (1 - clamp01(k)) ** power;

/** Rises fast from `at`, then dies away; 1 at its peak. */
export const pulse = (t: number, at: number, attack: number, decay: number): number => {
	if (t <= at) return 0;
	if (t < at + attack) return easeOut((t - at) / attack, 2);
	return Math.exp(-(t - at - attack) / decay);
};

/** A mass on a spring, let go at `at` one unit away from rest: 1 before, then settles on 0. */
export const settle = (t: number, at: number, frequency: number, damping: number): number => {
	if (t <= at) return 1;
	const x = t - at;
	const w = frequency * Math.PI * 2;
	const wd = w * Math.sqrt(Math.max(1e-4, 1 - damping * damping));
	return Math.exp(-damping * w * x) * (Math.cos(wd * x) + ((damping * w) / wd) * Math.sin(wd * x));
};

/** The same numbers in the same order every time (mulberry32). */
export function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let x = state;
		x = Math.imul(x ^ (x >>> 15), x | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
}
