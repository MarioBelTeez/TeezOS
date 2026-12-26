import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { exposeRegisterWindow } from "../../../scripts/vite-monaco-windows.ts";

test("the installed Monaco can be told about a panel's own window", () => {
	const patched = exposeRegisterWindow(readFileSync("node_modules/monaco-editor/esm/vs/base/browser/dom.js", "utf8"));
	expect(patched).toContain("const { registerWindow, getWindow,");
	expect(patched?.trimEnd().endsWith("export { registerWindow };")).toBe(true);
});

test("a Monaco that changed is noticed", () => {
	expect(exposeRegisterWindow("const { somethingElse } = {};")).toBeNull();
});
