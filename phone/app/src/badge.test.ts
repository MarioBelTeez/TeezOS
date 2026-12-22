import { describe, expect, it, vi } from "vitest";
import { needsYouCount, showBadge } from "./badge.ts";

describe("app-icon badge", () => {
	it("counts the chats that need the user", () => {
		expect(needsYouCount([{ waiting: true }, { waiting: false }, { waiting: true }])).toBe(2);
		expect(needsYouCount([])).toBe(0);
	});

	it("sets the count, clears it at zero, and leaves a browser without badges alone", async () => {
		const nav = { setAppBadge: vi.fn(async () => undefined), clearAppBadge: vi.fn(async () => undefined) };
		await showBadge(nav, 3);
		await showBadge(nav, 0);
		expect(nav.setAppBadge).toHaveBeenCalledWith(3);
		expect(nav.clearAppBadge).toHaveBeenCalledTimes(1);
		await expect(showBadge({}, 2)).resolves.toBeUndefined();
		await expect(showBadge({ setAppBadge: async () => Promise.reject(new Error("no")) }, 2)).resolves.toBeUndefined();
	});
});
