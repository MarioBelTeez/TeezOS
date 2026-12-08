import { describe, expect, test } from "vitest";
import { linkDestination } from "./link-target.ts";

const url = "https://belteez.com";

describe("linkDestination", () => {
	test("a left click stays in TeezOS", () => {
		expect(linkDestination("foreground-tab", url, true)).toBe("app");
	});

	test("a middle click goes to the system browser", () => {
		expect(linkDestination("background-tab", url, true)).toBe("system");
	});

	test("Shift+click goes to the system browser", () => {
		expect(linkDestination("new-window", url, true)).toBe("system");
	});

	test("with the Browser module off, or a very long link, the system browser takes it", () => {
		expect(linkDestination("foreground-tab", url, false)).toBe("system");
		expect(linkDestination("foreground-tab", `${url}/${"x".repeat(3000)}`, true)).toBe("system");
	});
});
