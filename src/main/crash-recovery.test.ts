import { describe, expect, test } from "vitest";
import { CrashLoopGuard } from "./crash-recovery.ts";

describe("CrashLoopGuard", () => {
	test("allows up to maxReloads crashes within the window, then stops", () => {
		let now = 1_000;
		const guard = new CrashLoopGuard({ maxReloads: 3, windowMs: 60_000, now: () => now });

		expect(guard.record()).toEqual({ shouldReload: true, count: 1 });
		now += 5_000;
		expect(guard.record()).toEqual({ shouldReload: true, count: 2 });
		now += 5_000;
		expect(guard.record()).toEqual({ shouldReload: true, count: 3 });
		now += 5_000;
		expect(guard.record()).toEqual({ shouldReload: false, count: 4 });
	});

	test("forgets crashes older than the window", () => {
		let now = 1_000;
		const guard = new CrashLoopGuard({ maxReloads: 2, windowMs: 60_000, now: () => now });

		expect(guard.record().shouldReload).toBe(true);
		now += 10_000;
		expect(guard.record().shouldReload).toBe(true);
		// Move past the 60s window for the first crash.
		now += 55_000;
		expect(guard.record()).toEqual({ shouldReload: true, count: 2 });
	});
});
