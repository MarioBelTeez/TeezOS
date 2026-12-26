import { describe, expect, test } from "vitest";
import { MIN_POPOUT, NO_POPOUTS, isOnScreen, parsePopoutState, popoutAllowed, popoutBounds, type PopoutTicket } from "./popout-window.ts";

const url = "file:///C:/Program%20Files/TeezOS/resources/app.asar/out/renderer/popout.html";
const ticket: PopoutTicket = { panel: "chat", url, expiresAt: 1_000 };

describe("popoutAllowed: the only window the app may open", () => {
	test("the page asked for this panel, with the exact page and its frame name", () => {
		expect(popoutAllowed({ url, frameName: "teez-popout:chat" }, ticket, 500)).toBe("chat");
	});

	test("nothing without a request over the bridge, or once it has run out", () => {
		expect(popoutAllowed({ url, frameName: "teez-popout:chat" }, null, 500)).toBeNull();
		expect(popoutAllowed({ url, frameName: "teez-popout:chat" }, ticket, 1_001)).toBeNull();
	});

	test("no other address, however close", () => {
		for (const other of [
			"https://example.com/popout.html",
			`${url}?x=1`,
			`${url}#x`,
			url.replace("popout.html", "index.html"),
			url.replace("file:///", "file://host/"),
			"about:blank",
			"javascript:alert(1)",
			"data:text/html,x",
			"",
		]) {
			expect(popoutAllowed({ url: other, frameName: "teez-popout:chat" }, ticket, 500)).toBeNull();
		}
	});

	test("no other frame name: another panel's, a link's, the browser's", () => {
		for (const frameName of ["", "_blank", "chat", "teez-popout:", "teez-popout:terminal", "teez-popout:chat ", "teez-popout:browser", "x-teez-popout:chat"]) {
			expect(popoutAllowed({ url, frameName }, ticket, 500)).toBeNull();
		}
		// Even a ticket for a panel that cannot move opens nothing.
		expect(popoutAllowed({ url, frameName: "teez-popout:browser" }, { ...ticket, panel: "browser" }, 500)).toBeNull();
	});
});

describe("popoutBounds", () => {
	const left = { x: 0, y: 0, width: 1920, height: 1040 };
	const right = { x: 1920, y: 0, width: 2560, height: 1400 };
	const main = { x: 100, y: 100, width: 1440, height: 900 };
	const inside = (box: { x: number; y: number; width: number; height: number }, area: typeof left): boolean =>
		box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height;

	test("with two screens it opens on the one the main window is not on", () => {
		expect(inside(popoutBounds({ saved: null, restoring: false, main, workAreas: [left, right] }), right)).toBe(true);
		expect(inside(popoutBounds({ saved: null, restoring: false, main: { ...main, x: 2000 }, workAreas: [left, right] }), left)).toBe(true);
	});

	test("its last place on that other screen is used again", () => {
		const saved = { x: 2100, y: 50, width: 800, height: 600 };
		expect(popoutBounds({ saved, restoring: false, main, workAreas: [left, right] })).toEqual(saved);
	});

	test("a last place on the main window's screen: only when reopening at a start", () => {
		const saved = { x: 50, y: 50, width: 800, height: 600 };
		const moved = popoutBounds({ saved, restoring: false, main, workAreas: [left, right] });
		expect(inside(moved, right)).toBe(true);
		expect(moved).toMatchObject({ width: 800, height: 600 });
		expect(popoutBounds({ saved, restoring: true, main, workAreas: [left, right] })).toEqual(saved);
	});

	test("a screen that is gone: it lands on one that is there", () => {
		const saved = { x: 2100, y: 50, width: 2400, height: 1300 };
		for (const restoring of [true, false]) expect(inside(popoutBounds({ saved, restoring, main, workAreas: [left] }), left)).toBe(true);
	});

	test("one screen: a step in from the main window, never off the edge", () => {
		expect(popoutBounds({ saved: null, restoring: false, main, workAreas: [left] })).toEqual({ x: 160, y: 160, width: 900, height: 700 });
		expect(inside(popoutBounds({ saved: null, restoring: false, main: { ...main, x: 1500, y: 700 }, workAreas: [left] }), left)).toBe(true);
	});

	test("a sliver on screen does not count as on screen", () => {
		expect(isOnScreen({ x: 1850, y: 0, width: 800, height: 600 }, [left])).toBe(false);
		expect(isOnScreen({ x: 1700, y: 0, width: 800, height: 600 }, [left])).toBe(true);
	});
});

describe("parsePopoutState", () => {
	const bounds = { x: 1, y: 2, width: 800, height: 600 };

	test("reads back what was saved", () => {
		const state = { places: { chat: { bounds, maximized: true } }, open: ["chat"] };
		expect(parsePopoutState(JSON.parse(JSON.stringify(state)))).toEqual(state);
	});

	test("drops anything it cannot use", () => {
		expect(parsePopoutState(null)).toEqual(NO_POPOUTS);
		expect(parsePopoutState("x")).toEqual(NO_POPOUTS);
		expect(parsePopoutState({ places: null, open: "chat" })).toEqual(NO_POPOUTS);
		expect(
			parsePopoutState({
				places: { chat: null, terminal: { bounds: { ...bounds, x: "1" } }, editor: { bounds: { ...bounds, width: MIN_POPOUT.width - 1 } }, browser: { bounds } },
				open: ["browser", "nope", 3, "git"],
			}),
		).toEqual({ places: {}, open: ["git"] });
	});
});
