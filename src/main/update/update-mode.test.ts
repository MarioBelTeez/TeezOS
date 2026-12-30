import { expect, test } from "vitest";
import { appBundle, isDeveloperIdSigned, updateMode } from "./update-mode.ts";

test("Windows always updates itself", () => {
	expect(updateMode("win32", {}, false)).toBe("auto");
});

test("Linux: the AppImage updates itself, an installed package does not", () => {
	expect(updateMode("linux", { APPIMAGE: "/home/a/TeezOS.AppImage" }, false)).toBe("auto");
	expect(updateMode("linux", {}, false)).toBe("manual");
});

test("macOS: only with a Developer ID signature", () => {
	expect(updateMode("darwin", {}, true)).toBe("auto");
	expect(updateMode("darwin", {}, false)).toBe("manual");
});

test("reads codesign's answer", () => {
	expect(isDeveloperIdSigned("Identifier=com.x\nAuthority=Developer ID Application: Someone (AAAA)\nAuthority=Apple Root CA\n")).toBe(true);
	expect(isDeveloperIdSigned("Identifier=com.x\nSignature=adhoc\nTeamIdentifier=not set\n")).toBe(false);
	expect(isDeveloperIdSigned("Authority=Apple Development: Someone (AAAA)\n")).toBe(false);
	expect(isDeveloperIdSigned("code object is not signed at all")).toBe(false);
});

test("the bundle around the program", () => {
	expect(appBundle("/Applications/TeezOS.app/Contents/MacOS/TeezOS")).toMatch(/\/Applications\/TeezOS\.app$/);
});
