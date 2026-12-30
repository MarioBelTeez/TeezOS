import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { autostartEnabled, autostartEntry, autostartFile, autostartTarget, quoteExec, readAutostart, writeAutostart } from "./autostart.ts";

let dir = "";
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "teezos-autostart-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("the autostart folder follows XDG_CONFIG_HOME when it is an absolute path", () => {
	expect(autostartFile({}, "/home/a")).toBe("/home/a/.config/autostart/teezos.desktop");
	expect(autostartFile({ XDG_CONFIG_HOME: "/cfg" }, "/home/a")).toBe("/cfg/autostart/teezos.desktop");
	expect(autostartFile({ XDG_CONFIG_HOME: "cfg" }, "/home/a")).toBe("/home/a/.config/autostart/teezos.desktop");
});

test("an AppImage starts from its own file, not from the folder it is mounted on", () => {
	expect(autostartTarget({ APPIMAGE: "/home/a/TeezOS.AppImage" }, "/tmp/.mount_x/teezos")).toBe("/home/a/TeezOS.AppImage");
	expect(autostartTarget({}, "/opt/TeezOS/teezos")).toBe("/opt/TeezOS/teezos");
});

test("a path with spaces and special characters stays one argument", () => {
	expect(quoteExec("/home/a/My Apps/TeezOS.AppImage")).toBe('"/home/a/My Apps/TeezOS.AppImage"');
	expect(quoteExec("/a/50%")).toBe('"/a/50%%"');
	expect(quoteExec("/a/$x")).toBe('"/a/\\\\$x"');
});

test("off when hidden or disabled by the desktop", () => {
	expect(autostartEnabled(null)).toBe(false);
	expect(autostartEnabled(autostartEntry("/x"))).toBe(true);
	expect(autostartEnabled("[Desktop Entry]\nHidden=true\n")).toBe(false);
	expect(autostartEnabled("[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n")).toBe(false);
});

test("written, read back and removed", () => {
	const file = join(dir, "autostart", "teezos.desktop");
	expect(readAutostart(file)).toBe(false);
	writeAutostart(file, "/opt/TeezOS/teezos", true);
	expect(readFileSync(file, "utf8")).toContain('Exec="/opt/TeezOS/teezos"');
	expect(readAutostart(file)).toBe(true);
	writeAutostart(file, "/opt/TeezOS/teezos", false);
	expect(readAutostart(file)).toBe(false);
	writeAutostart(file, "/opt/TeezOS/teezos", false);
});
