import { describe, expect, test } from "vitest";
import { renderBootFoley } from "./boot-foley.ts";

describe("renderBootFoley", () => {
	test.each(["slash", "relay", "arcade"] as const)("%s renders finite stereo PCM under 0.5s with normalized peak and a silent tail", (signature) => {
		const pcm = renderBootFoley(signature, 44_100);
		expect(pcm.sampleRate).toBe(44_100);
		expect(pcm.duration).toBeGreaterThan(0.3);
		expect(pcm.duration).toBeLessThan(0.5);
		expect(pcm.left.length).toBe(pcm.right.length);
		expect(pcm.peak).toBeGreaterThan(0.8);
		expect(pcm.peak).toBeLessThanOrEqual(0.9);

		for (let i = 0; i < pcm.left.length; i++) {
			expect(Number.isFinite(pcm.left[i])).toBe(true);
			expect(Number.isFinite(pcm.right[i])).toBe(true);
		}

		// Final samples fade cleanly to silence so there is never an end-of-buffer click.
		const tailFrames = 64;
		for (let i = pcm.left.length - 4; i < pcm.left.length; i++) {
			expect(Math.abs(pcm.left[i]!)).toBeLessThan(0.01);
			expect(Math.abs(pcm.right[i]!)).toBeLessThan(0.01);
		}
		expect(pcm.left.length).toBeGreaterThan(tailFrames);
	});

	test("slash signature sweeps across stereo rather than playing identical mono channels", () => {
		const pcm = renderBootFoley("slash", 44_100);
		let stereoDiff = 0;
		for (let i = 0; i < pcm.left.length; i++) {
			stereoDiff += Math.abs(pcm.left[i]! - pcm.right[i]!);
		}
		expect(stereoDiff / pcm.left.length).toBeGreaterThan(0.002);
	});
});
