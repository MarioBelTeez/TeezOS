import { describe, expect, test } from "vitest";
import { altDigit, appModifier, appModifierFlags, fileManagerName, shortcutText, trashName } from "./platform.ts";

const key = (name: string, over: { ctrlKey?: boolean; metaKey?: boolean } = {}) => ({ key: name, ctrlKey: false, metaKey: false, ...over });

describe("appModifier", () => {
	test("Control or the Windows key on Windows and Linux, as before", () => {
		for (const platform of ["win32", "linux"]) {
			expect(appModifier(key("k", { ctrlKey: true }), platform)).toBe(true);
			expect(appModifier(key("k", { metaKey: true }), platform)).toBe(true);
			expect(appModifier(key("k"), platform)).toBe(false);
		}
	});

	test("Command on a Mac; Control stays with the shell and the text fields", () => {
		expect(appModifier(key("k", { metaKey: true }), "darwin")).toBe(true);
		expect(appModifier(key("k", { ctrlKey: true }), "darwin")).toBe(false);
	});

	test("Tab and the backtick stay on Control on a Mac: Command is the system's there", () => {
		for (const name of ["Tab", "`"]) {
			expect(appModifier(key(name, { ctrlKey: true }), "darwin")).toBe(true);
			expect(appModifier(key(name, { metaKey: true }), "darwin")).toBe(false);
		}
	});

	test("a shortcut made in code passes on every system", () => {
		for (const platform of ["win32", "linux", "darwin"]) {
			for (const name of ["k", "Tab", "`"]) {
				expect(appModifier({ key: name, ...appModifierFlags(name, true, platform) }, platform)).toBe(true);
				expect(appModifier({ key: name, ...appModifierFlags(name, false, platform) }, platform)).toBe(false);
			}
		}
	});
});

describe("altDigit", () => {
	test("the typed digit everywhere, the physical key on a Mac", () => {
		expect(altDigit({ key: "3", code: "Digit3", alt: true }, "win32")).toBe("3");
		expect(altDigit({ key: "£", code: "Digit3", alt: true }, "darwin")).toBe("3");
		expect(altDigit({ key: "£", code: "Digit3", alt: true }, "win32")).toBeNull();
		expect(altDigit({ key: "3", code: "Digit3", alt: false }, "darwin")).toBeNull();
		expect(altDigit({ key: "º", code: "Digit0", alt: true }, "darwin")).toBeNull();
	});
});

describe("shortcutText", () => {
	test("unchanged off the Mac", () => {
		expect(shortcutText("Save (Ctrl+S)", "win32")).toBe("Save (Ctrl+S)");
		expect(shortcutText("Save (Ctrl+S)", "linux")).toBe("Save (Ctrl+S)");
	});

	test.each([
		["Ctrl+K", "⌘K"],
		["Settings (Ctrl+,)", "Settings (⌘,)"],
		["Ctrl+Shift+F", "⇧⌘F"],
		["Zoom out (Ctrl+-)", "Zoom out (⌘-)"],
		["Ctrl+1 / Ctrl+`", "⌘1 / ⌃`"],
		["Ctrl+Shift+Tab", "⌃⇧Tab"],
		["Ctrl+Shift+Space", "⌃⇧Space"],
		["Alt+←", "⌘["],
		["Forward (Alt+Right)", "Forward (⌘])"],
		["Alt+1..9", "⌥1..9"],
		["Previous (Shift+Enter)", "Previous (⇧Enter)"],
		["Ctrl+Y", "⇧⌘Z"],
		["on desk", "on desk"],
	])("%s is %s on a Mac", (from, to) => {
		expect(shortcutText(from, "darwin")).toBe(to);
	});
});

test("the system's own names", () => {
	expect([fileManagerName("win32"), fileManagerName("darwin"), fileManagerName("linux")]).toEqual(["File Explorer", "Finder", "file manager"]);
	expect([trashName("win32"), trashName("darwin"), trashName("linux")]).toEqual(["Recycle Bin", "Trash", "Trash"]);
});
