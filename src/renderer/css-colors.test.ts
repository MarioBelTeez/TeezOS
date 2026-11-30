import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";

/**
 * CSS cannot glue an alpha onto a variable: `var(--color-red)55` is invalid,
 * so the whole declaration is dropped. That made the text selection highlight
 * transparent from the themes release (0.4.1) to 0.4.5: text was selected but
 * nothing showed. Use color-mix(in srgb, var(--x) N%, transparent) instead.
 */
describe("index.css", () => {
	test("no alpha glued onto a CSS variable", () => {
		const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
		expect(css.match(/var\(--[\w-]+\)[0-9a-fA-F]{2}\b/g) ?? []).toEqual([]);
	});
});
