import { describe, expect, test } from "vitest";
import { LoadWatch, QUALITY, pickTier, pixelRatioFor } from "./quality.ts";

describe("pickTier", () => {
	test.each([
		["ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)", 16, "high"],
		["ANGLE (AMD, AMD Radeon RX 7600 Direct3D11)", 12, "high"],
		["ANGLE (NVIDIA, NVIDIA GeForce GTX 960 Direct3D11)", 8, "medium"],
		["ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)", 8, "medium"],
		["ANGLE (Intel, Intel(R) UHD Graphics 600 Direct3D11)", 4, "low"],
		["ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)", 16, "low"],
		["Google SwiftShader", 16, "low"],
	])("%s", (card, cores, tier) => {
		expect(pickTier(card, cores)).toBe(tier);
	});
});

test("never more pixels than the quality allows, never more than the screen has", () => {
	expect(pixelRatioFor(2560, 1440, 1.5, QUALITY.high)).toBeCloseTo(1.5);
	expect(pixelRatioFor(1280, 720, 1, QUALITY.high)).toBe(1);
	const ratio = pixelRatioFor(5120, 1440, 2, QUALITY.medium);
	expect(5120 * ratio * (1440 * ratio)).toBeLessThanOrEqual(QUALITY.medium.maxPixels + 1);
});

describe("LoadWatch", () => {
	const run = (watch: LoadWatch, ms: number, frames: number): number => Array.from({ length: frames }, () => watch.frame(ms)).filter(Boolean).length;
	test("smooth frames change nothing", () => {
		const watch = new LoadWatch();
		expect(run(watch, 16.7, 300)).toBe(0);
		expect(watch.scale).toBe(1);
	});
	test("late frames draw less, down to a floor", () => {
		const watch = new LoadWatch();
		expect(run(watch, 40, 300)).toBe(3);
		expect(watch.scale).toBeGreaterThan(0.4);
	});
	test("one long gap is not the drawing's fault", () => {
		const watch = new LoadWatch();
		watch.frame(900);
		expect(run(watch, 8, 60)).toBe(0);
	});
});
