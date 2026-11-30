import { describe, expect, test } from "vitest";
import { tabAfterHandover } from "./phone-handover.ts";

describe("tabAfterHandover", () => {
	test("the tab to the right takes over, like closing a tab", () => {
		expect(tabAfterHandover(["a", "b", "c"], "b")).toBe("c");
	});
	test("the last tab hands over to the one on its left", () => {
		expect(tabAfterHandover(["a", "b", "c"], "c")).toBe("b");
	});
	test("no other tab: null, so a new Claude chat opens (never the default agent)", () => {
		expect(tabAfterHandover(["a"], "a")).toBeNull();
		expect(tabAfterHandover([], "a")).toBeNull();
	});
});
