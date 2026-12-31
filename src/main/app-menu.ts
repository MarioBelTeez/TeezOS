import type { MenuItemConstructorOptions } from "electron";

/**
 * The macOS menu bar. Without one of its own the app gets Electron's default,
 * whose Cmd+W closes the whole window and Cmd+R reloads it, both of which
 * TeezOS uses for tabs. The Edit roles are not decoration: on macOS copy,
 * paste and undo only reach a text field through them.
 */
export function macAppMenu(options: { readonly name: string; readonly dev: boolean; readonly openSettings: () => void }): MenuItemConstructorOptions[] {
	return [
		{
			label: options.name,
			submenu: [
				{ role: "about" },
				{ type: "separator" },
				// The window gets the key first and answers it; the menu acts on a click.
				{ label: "Settings...", accelerator: "Command+,", click: options.openSettings },
				{ type: "separator" },
				{ role: "services" },
				{ type: "separator" },
				{ role: "hide" },
				{ role: "hideOthers" },
				{ role: "unhide" },
				{ type: "separator" },
				{ role: "quit" },
			],
		},
		{
			label: "File",
			submenu: [{ role: "close", accelerator: "Shift+Command+W" }],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "pasteAndMatchStyle" },
				{ role: "delete" },
				{ role: "selectAll" },
			],
		},
		{
			label: "View",
			submenu: [...(options.dev ? [{ role: "toggleDevTools" } as const, { type: "separator" } as const] : []), { role: "togglefullscreen" }],
		},
		{
			label: "Window",
			role: "window",
			submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }],
		},
	];
}
