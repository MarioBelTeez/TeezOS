import type { Plugin } from "vite";

/**
 * Monaco can draw in several windows, but its npm build drops the one function
 * that tells it about a second one. Without it an editor in a panel's own window
 * gives the focus back to the main window: its right-click menu opens and does
 * nothing. This puts the function back among the exports of its dom.js.
 */

const DOM = /monaco-editor\/esm\/vs\/base\/browser\/dom\.js$/;
const TAKEN = "const { getWindow, getDocument,";

export function exposeRegisterWindow(code: string): string | null {
	if (!code.includes(TAKEN) || !code.includes("registerWindow(window) {")) return null;
	return `${code.replace(TAKEN, "const { registerWindow, getWindow, getDocument,")}\nexport { registerWindow };\n`;
}

export function monacoWindows(): Plugin {
	return {
		name: "teez-monaco-windows",
		enforce: "pre",
		transform(code, id) {
			if (!DOM.test(id.replaceAll("\\", "/").split("?")[0] ?? "")) return null;
			const patched = exposeRegisterWindow(code);
			// A Monaco update moved it: stop the build rather than ship a menu that does nothing.
			if (patched === null) this.error("Monaco's dom.js changed: scripts/vite-monaco-windows.ts must follow.");
			return { code: patched, map: null };
		},
	};
}
