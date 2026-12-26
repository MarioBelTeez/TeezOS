import { expect, test } from "vitest";
import { PANEL_KINDS } from "./desks.ts";
import { POPOUT_KINDS, canPopOut, popoutBlocked, popoutFrameName, popoutKindOf } from "./popouts.ts";

test("the browser stays in the main window, and says why", () => {
	expect(canPopOut("browser")).toBe(false);
	expect(popoutBlocked("browser", false)).toMatch(/browser stays/);
});

test("a locked layout keeps every panel where it is", () => {
	expect(popoutBlocked("chat", false)).toBeNull();
	for (const panel of PANEL_KINDS) expect(popoutBlocked(panel, true)).not.toBeNull();
});

test("a window's frame name gives its panel back, and only for panels that can move", () => {
	for (const panel of POPOUT_KINDS) expect(popoutKindOf(popoutFrameName(panel))).toBe(panel);
	expect(popoutKindOf(popoutFrameName("browser"))).toBeNull();
	expect(popoutKindOf("_blank")).toBeNull();
});
