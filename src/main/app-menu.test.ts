import type { MenuItemConstructorOptions } from "electron";
import { expect, test } from "vitest";
import { macAppMenu } from "./app-menu.ts";

const flat = (items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
	items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flat(item.submenu) : [])]);

const items = flat(macAppMenu({ name: "TeezOS", dev: false, openSettings: () => {} }));
const roles = items.map((item) => item.role).filter(Boolean);

test("has the edit roles, without which Cmd+C and Cmd+V do nothing on macOS", () => {
	expect(roles).toEqual(expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll", "quit", "hide"]));
});

test("leaves Cmd+W and Cmd+R to the app", () => {
	expect(items.find((item) => item.role === "close")?.accelerator).toBe("Shift+Command+W");
	expect(roles).not.toContain("reload");
	expect(roles).not.toContain("forceReload");
	expect(roles).not.toContain("resetZoom");
});

test("developer tools only in a dev run", () => {
	expect(roles).not.toContain("toggleDevTools");
	expect(flat(macAppMenu({ name: "TeezOS", dev: true, openSettings: () => {} })).map((item) => item.role)).toContain("toggleDevTools");
});
