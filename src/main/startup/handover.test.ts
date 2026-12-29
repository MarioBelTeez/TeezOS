import { describe, expect, test } from "vitest";
import { fadeOpacity, frameReport, handoverStep } from "./handover.ts";

describe("handoverStep", () => {
	test("the app being ready first never cuts the animation short", () => {
		expect(handoverStep({ over: false, skipped: false, ready: false })).toBe("play");
		expect(handoverStep({ over: false, skipped: false, ready: true })).toBe("play");
	});
	test("over before the app is ready: hold, then leave", () => {
		expect(handoverStep({ over: true, skipped: false, ready: false })).toBe("hold");
		expect(handoverStep({ over: true, skipped: true, ready: false })).toBe("hold");
		expect(handoverStep({ over: true, skipped: true, ready: true })).toBe("leave");
	});
});

test("the fade goes from opaque to clear and never back", () => {
	expect(fadeOpacity(0, 400)).toBe(1);
	expect(fadeOpacity(400, 400)).toBe(0);
	expect(fadeOpacity(900, 400)).toBe(0);
	let last = 1;
	for (let ms = 0; ms <= 400; ms += 10) {
		const now = fadeOpacity(ms, 400);
		expect(now).toBeLessThanOrEqual(last);
		last = now;
	}
});

test("the frame report reads the middle, the slow end and the worst", () => {
	expect(frameReport([])).toBe("no frames measured");
	expect(frameReport([8, 8, 8, 40])).toBe("4 frames, median 8.0 ms, 95 % under 40.0 ms, longest 40.0 ms");
});
