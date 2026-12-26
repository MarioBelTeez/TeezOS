import { describe, expect, test } from "vitest";
import { turnDuration } from "./turn-duration.ts";

describe("turnDuration", () => {
	test("a short turn keeps its tenth of a second", () => {
		expect(turnDuration(0)).toBe("0.0s");
		expect(turnDuration(8_420)).toBe("8.4s");
		expect(turnDuration(59_900)).toBe("59.9s");
	});

	test("from a minute on it counts in minutes, from an hour on in hours", () => {
		expect(turnDuration(60_000)).toBe("1m 00s");
		expect(turnDuration(288_700)).toBe("4m 48s");
		expect(turnDuration(3_599_000)).toBe("59m 59s");
		expect(turnDuration(3_600_000)).toBe("1h 00m");
		expect(turnDuration(7_500_000)).toBe("2h 05m");
	});

	test("just under a minute never reads as 60 seconds", () => {
		expect(turnDuration(59_990)).toBe("59.9s");
	});
});
