import { describe, expect, test } from "vitest";
import { SKIP_AFTER_MS, skips } from "./skip.ts";

describe("skipping the startup animation", () => {
	test("Escape, Space, Enter and a click skip it", () => {
		for (const key of ["Escape", " ", "Enter"]) expect(skips({ key, repeat: false }, 1000)).toBe(true);
		expect(skips(null, 1000)).toBe(true);
	});

	test("other keys do not", () => {
		expect(skips({ key: "a", repeat: false }, 1000)).toBe(false);
		expect(skips({ key: "Alt", repeat: false }, 1000)).toBe(false);
	});

	test("nor does what opened it: the second half of a double click, or Enter still held", () => {
		expect(skips(null, SKIP_AFTER_MS - 1)).toBe(false);
		expect(skips({ key: "Enter", repeat: false }, 90)).toBe(false);
		expect(skips({ key: "Enter", repeat: true }, 1000)).toBe(false);
	});
});
