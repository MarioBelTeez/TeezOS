import { describe, expect, test } from "vitest";
import { capUsedPct, overCap, planWindows, usageNotice } from "./plan-headroom.ts";

const w = (pct: number) => ({ pct, resetsAt: null });
const usage = (claudeWeek: number, codex5h: number) =>
	planWindows({
		claudeUsage: { fiveHour: w(10), weekly: w(claudeWeek), weeklyOpus: null, weeklySonnet: null, models: [] },
		agyUsage: null,
		codexUsage: { fiveHour: w(codex5h), weekly: null },
	});

describe("usageNotice", () => {
	test("says nothing while every plan is under 80%", () => {
		expect(usageNotice(usage(50, 60), new Map())).toBeNull();
	});

	test("names a plan once when it crosses 80, again at 90, not in between", () => {
		const announced = new Map<string, number>();
		expect(usageNotice(usage(82, 10), announced)).toContain("Claude week 82% used");
		expect(usageNotice(usage(85, 10), announced)).toBeNull();
		expect(usageNotice(usage(91, 10), announced)).toContain("Claude week 91% used");
	});

	test("a window that reset can be announced again", () => {
		const announced = new Map<string, number>();
		usageNotice(usage(82, 10), announced);
		expect(usageNotice(usage(5, 10), announced)).toBeNull();
		expect(usageNotice(usage(83, 10), announced)).toContain("Claude week");
	});

	test("the user's cap is a band of its own, and the note says workers are refused", () => {
		const note = usageNotice(usage(30, 72), new Map(), 30);
		expect(note).toContain("Codex 5-hour 72% used");
		expect(note).toContain("keeps 30% of each plan: new codex workers are refused");
	});

	test("it is marked as not coming from the user", () => {
		expect(usageNotice(usage(95, 0), new Map())).toMatch(/^\[TeezOS usage note, not from the user:/);
	});
});

describe("overCap / capUsedPct", () => {
	test("keep 20% means 80% used is the line; 0 or nothing is no cap", () => {
		expect(capUsedPct(20)).toBe(80);
		expect(capUsedPct(0)).toBeNull();
		expect(capUsedPct(undefined)).toBeNull();
		expect(overCap(usage(85, 10), 20)).toEqual(["claude"]);
		expect(overCap(usage(85, 90), null)).toEqual([]);
	});
});
