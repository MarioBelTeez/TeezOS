import { describe, expect, test } from "vitest";
import { DEFAULT_STARTUP, STARTUP_ANIMATIONS, STARTUP_ANIMATION_IDS, normalizeStartup, parseStartupQuery, startupQuery } from "./startup-experience.ts";

describe("normalizeStartup", () => {
	test("nothing saved yet: on, Genesis, sound at 35 %", () => {
		expect(normalizeStartup(undefined)).toEqual({ play: false, animation: "genesis", sound: true, volume: 35 });
	});
	test("keeps what was chosen, drops what makes no sense", () => {
		expect(normalizeStartup({ play: false, animation: "genesis", sound: false, volume: 0 })).toEqual({ play: false, animation: "genesis", sound: false, volume: 0 });
		expect(normalizeStartup({ play: "yes", animation: "other", sound: 1, volume: 400 })).toEqual({ ...DEFAULT_STARTUP, volume: 100 });
	});
});

test("every animation is described once", () => {
	expect(STARTUP_ANIMATIONS.map((a) => a.id)).toEqual([...STARTUP_ANIMATION_IDS]);
});

describe("the page's address", () => {
	test("says the same at both ends", () => {
		const request = { animation: "genesis", volume: 35, background: "#050307", still: false, preview: true } as const;
		expect(parseStartupQuery(`?${new URLSearchParams(startupQuery(request))}`)).toEqual(request);
	});
	test("falls back to something safe", () => {
		expect(parseStartupQuery("?animation=x&volume=abc&background=red")).toEqual({ animation: "genesis", volume: 0, background: "#050307", still: false, preview: false });
	});
});
