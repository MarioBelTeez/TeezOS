import { describe, expect, test } from "vitest";
import { pageKeyAction, type PageKey } from "./keys.ts";

const press = (key: string, over: Partial<PageKey> = {}): PageKey => ({ key, code: "", control: false, meta: false, shift: false, alt: false, ...over });

describe("on Windows and Linux", () => {
	const on = (key: string, over: Partial<PageKey> = {}) => pageKeyAction(press(key, over), "win32");

	test("the browser's own keys", () => {
		expect(on("f", { control: true })).toEqual({ kind: "shortcut", action: "find" });
		expect(on("W", { control: true })).toEqual({ kind: "shortcut", action: "close-tab" });
		expect(on("F5")).toEqual({ kind: "reload", hard: false });
		expect(on("F5", { shift: true })).toEqual({ kind: "reload", hard: true });
		expect(on("r", { control: true })).toEqual({ kind: "reload", hard: true });
		expect(on("ArrowLeft", { alt: true })).toEqual({ kind: "history", direction: "back" });
		expect(on("+", { control: true, shift: true })).toEqual({ kind: "zoom", step: 1 });
		expect(on("0", { control: true })).toEqual({ kind: "zoom", step: 0 });
		expect(on("Escape")).toEqual({ kind: "shortcut", action: "escape" });
	});

	test("the app's shortcuts go to the app, the rest stays with the page", () => {
		expect(on("k", { control: true })).toEqual({ kind: "app", key: "k", ctrl: true, shift: false, alt: false });
		expect(on("Tab", { control: true, shift: true })).toEqual({ kind: "app", key: "Tab", ctrl: true, shift: true, alt: false });
		expect(on("3", { alt: true })).toEqual({ kind: "app", key: "3", ctrl: false, shift: false, alt: true });
		expect(on("b", { control: true })).toBeNull();
		expect(on("a")).toBeNull();
		expect(on("ArrowLeft")).toBeNull();
	});
});

describe("on a Mac", () => {
	const on = (key: string, over: Partial<PageKey> = {}) => pageKeyAction(press(key, over), "darwin");

	test("Command is the app's key; Control stays with the page", () => {
		expect(on("l", { meta: true })).toEqual({ kind: "shortcut", action: "address" });
		expect(on("f", { control: true })).toBeNull();
		expect(on("k", { control: true })).toBeNull();
		expect(on("Tab", { control: true })).toEqual({ kind: "app", key: "Tab", ctrl: true, shift: false, alt: false });
	});

	test("Cmd+[ and Cmd+] move through the history; Option+arrows are the text field's", () => {
		expect(on("[", { meta: true })).toEqual({ kind: "history", direction: "back" });
		expect(on("]", { meta: true })).toEqual({ kind: "history", direction: "forward" });
		expect(on("ArrowLeft", { alt: true })).toBeNull();
	});

	test("Option+digit is passed on as the digit, not as the symbol it types", () => {
		expect(on("™", { alt: true, code: "Digit2" })).toEqual({ kind: "app", key: "2", ctrl: false, shift: false, alt: true });
	});
});
