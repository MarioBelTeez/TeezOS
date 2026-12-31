import { describe, expect, test, vi } from "vitest";
import { mainWindowChrome, panelWindowChrome, removeWindowMenu, setWindowOverlay, startupWindowChrome } from "./window-chrome.ts";

const overlay = { color: "#000000", symbolColor: "#ffffff", height: 32 };

test("the main window has no frame, but keeps the system's buttons on macOS", () => {
	expect(mainWindowChrome("win32")).toEqual({ frame: false });
	expect(mainWindowChrome("linux")).toEqual({ frame: false });
	expect(mainWindowChrome("darwin")).toMatchObject({ titleBarStyle: "hidden", trafficLightPosition: expect.anything() });
	expect(mainWindowChrome("darwin")).not.toHaveProperty("frame");
});

test("a panel's window: the drawn overlay on Windows and Linux, the system's buttons on macOS", () => {
	expect(panelWindowChrome("win32", overlay)).toEqual({ titleBarStyle: "hidden", titleBarOverlay: overlay });
	expect(panelWindowChrome("linux", overlay)).toEqual({ titleBarStyle: "hidden", titleBarOverlay: overlay });
	expect(panelWindowChrome("darwin", overlay)).not.toHaveProperty("titleBarOverlay");
});

test("the startup window is full screen on Linux only, and sized by hand elsewhere", () => {
	expect(startupWindowChrome("win32")).toEqual({ frame: false, fullscreen: false, byHand: true });
	expect(startupWindowChrome("linux")).toEqual({ frame: false, fullscreen: true, byHand: false });
	expect(startupWindowChrome("darwin")).toMatchObject({ enableLargerThanScreen: true, fullscreenable: false, byHand: true });
	expect(startupWindowChrome("darwin")).not.toHaveProperty("fullscreen");
});

describe("calls macOS does not have", () => {
	test("are made on Windows and Linux", () => {
		const window = { removeMenu: vi.fn(), setTitleBarOverlay: vi.fn() };
		removeWindowMenu(window, "win32");
		setWindowOverlay(window, overlay, "linux");
		expect(window.removeMenu).toHaveBeenCalledOnce();
		expect(window.setTitleBarOverlay).toHaveBeenCalledWith(overlay);
	});

	test("are skipped on macOS", () => {
		const window = { removeMenu: vi.fn(), setTitleBarOverlay: vi.fn() };
		removeWindowMenu(window, "darwin");
		setWindowOverlay(window, overlay, "darwin");
		expect(window.removeMenu).not.toHaveBeenCalled();
		expect(window.setTitleBarOverlay).not.toHaveBeenCalled();
	});
});
