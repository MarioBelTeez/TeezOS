import { expect, test } from "vitest";
import { easeOut, pulse, seededRandom, settle, smooth, span } from "./timeline.ts";

test("spans stay between 0 and 1, whatever the time", () => {
	for (const t of [-5, 0, 0.99, 1, 1.5, 2, 9]) {
		for (const f of [span, smooth]) {
			expect(f(t, 1, 2)).toBeGreaterThanOrEqual(0);
			expect(f(t, 1, 2)).toBeLessThanOrEqual(1);
		}
	}
	expect([smooth(1, 1, 2), smooth(1.5, 1, 2), smooth(2, 1, 2)]).toEqual([0, 0.5, 1]);
	expect([easeOut(-1), easeOut(2)]).toEqual([0, 1]);
});

test("a pulse is nothing before its moment and dies away after it", () => {
	expect(pulse(1, 1, 0.1, 0.2)).toBe(0);
	expect(pulse(1.1, 1, 0.1, 0.2)).toBeCloseTo(1);
	expect(pulse(4, 1, 0.1, 0.2)).toBeLessThan(0.001);
});

test("a spring starts at 1, overshoots a little and comes to rest", () => {
	const at = Array.from({ length: 200 }, (_, i) => settle(i / 100, 0, 2.2, 0.55));
	expect(at[0]).toBe(1);
	expect(Math.min(...at)).toBeLessThan(0);
	expect(Math.min(...at)).toBeGreaterThan(-0.25);
	expect(Math.abs(at.at(-1)!)).toBeLessThan(0.001);
});

test("the same seed gives the same numbers", () => {
	const [a, b, c] = [seededRandom(7), seededRandom(7), seededRandom(8)];
	const first = Array.from({ length: 5 }, a);
	expect(Array.from({ length: 5 }, b)).toEqual(first);
	expect(Array.from({ length: 5 }, c)).not.toEqual(first);
	expect(first.every((v) => v >= 0 && v < 1)).toBe(true);
});
