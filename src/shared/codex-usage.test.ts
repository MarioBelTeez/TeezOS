import { describe, expect, test } from "vitest";
import { normaliseCodexUsage } from "./usage.ts";

const window = (usedPercent: number, windowDurationMins: number | null, resetsAt: number | null) => ({ usedPercent, windowDurationMins, resetsAt });

describe("normaliseCodexUsage", () => {
	test("primary 5-hour and secondary weekly become the two bars, resets in ms", () => {
		const usage = normaliseCodexUsage({ rateLimits: { primary: window(42, 300, 1_766_400_000), secondary: window(81.5, 10_080, 1_766_900_000) } });
		expect(usage).toEqual({
			fiveHour: { pct: 42, resetsAt: 1_766_400_000_000 },
			weekly: { pct: 81.5, resetsAt: 1_766_900_000_000 },
		});
	});

	test("the window's length decides which bar it is, not its name", () => {
		const usage = normaliseCodexUsage({ rateLimits: { primary: window(10, 10_080, null), secondary: null } });
		expect(usage).toEqual({ fiveHour: null, weekly: { pct: 10, resetsAt: null } });
	});

	test("nothing readable is null, so no empty bars show", () => {
		expect(normaliseCodexUsage(null)).toBeNull();
		expect(normaliseCodexUsage({ rateLimits: { primary: null, secondary: null } })).toBeNull();
		expect(normaliseCodexUsage({ rateLimits: { primary: { usedPercent: "lots" } } })).toBeNull();
	});

	test("percentages are clamped to 0-100", () => {
		expect(normaliseCodexUsage({ rateLimits: { primary: window(140, 300, null) } })?.fiveHour?.pct).toBe(100);
	});
});
