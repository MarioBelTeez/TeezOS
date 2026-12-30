import { describe, expect, test } from "vitest";
import { bayerDitherDataUrl, halftonePatternStyle, simplexGrainDataUrl, slashStripeStyle } from "./patterns.ts";

describe("procedural surface textures", () => {
	test("simplexGrainDataUrl is deterministic per seed and changes across seeds", () => {
		const a1 = simplexGrainDataUrl({ seed: 7, cells: 16 });
		const a2 = simplexGrainDataUrl({ seed: 7, cells: 16 });
		const b = simplexGrainDataUrl({ seed: 99, cells: 16 });
		expect(a1).toBe(a2);
		expect(a1).not.toBe(b);
		expect(a1.startsWith("data:image/svg+xml;utf8,")).toBe(true);
	});

	test("bayerDitherDataUrl scales filled pixel count monotonically with density", () => {
		const empty = decodeURIComponent(bayerDitherDataUrl({ density: 0 }));
		const mid = decodeURIComponent(bayerDitherDataUrl({ density: 0.5 }));
		const full = decodeURIComponent(bayerDitherDataUrl({ density: 1 }));
		const countRects = (svg: string): number => (svg.match(/<rect\b/g) ?? []).length;
		expect(countRects(empty)).toBe(0);
		expect(countRects(mid)).toBe(8);
		expect(countRects(full)).toBe(16);
	});

	test("halftonePatternStyle and slashStripeStyle use theme tokens by default", () => {
		const dots = halftonePatternStyle();
		expect(String(dots.backgroundImage)).toContain("--color-red-rgb");
		const stripes = slashStripeStyle();
		expect(String(stripes.backgroundImage)).toContain("-14deg");
		expect(String(stripes.backgroundImage)).toContain("--color-red-rgb");
	});
});
