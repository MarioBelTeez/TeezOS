import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DEFAULT_THEME_ID, THEME_IDS, THEMES, isThemeId, themeById, themeVars } from "./themes.ts";

/** WCAG relative luminance contrast of two "#rrggbb" colours. */
function contrast(a: string, b: string): number {
	const lum = (hex: string): number => {
		const n = Number.parseInt(hex.slice(1), 16);
		const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
			const v = c / 255;
			return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (bl ?? 0);
	};
	const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
	return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe("themes", () => {
	test("BelTeez Crimson is the default and every listed id has a theme", () => {
		expect(DEFAULT_THEME_ID).toBe("belteez-crimson");
		expect(THEMES.map((t) => t.id)).toEqual([...THEME_IDS]);
	});

	test("only known ids are themes", () => {
		expect(isThemeId("nord-frost")).toBe(true);
		expect(isThemeId("daylight-clean")).toBe(false);
		expect(isThemeId(undefined)).toBe(false);
	});

	test("an unknown id falls back to the default rather than throwing", () => {
		expect(themeById("gone-theme").id).toBe("belteez-crimson");
	});

	test("the crimson theme reproduces index.css exactly, so the default look does not shift", () => {
		const css = readFileSync(new URL("../renderer/index.css", import.meta.url), "utf8");
		const vars = themeVars(themeById("belteez-crimson"));
		for (const name of ["--color-red", "--color-red-hot", "--color-bg", "--color-surface", "--color-surface-2", "--color-border", "--color-muted", "--color-text"]) {
			const match = css.match(new RegExp(`${name}:\\s*([^;]+);`));
			expect(match?.[1]?.trim().toLowerCase(), name).toBe(vars[name]);
		}
	});

	test("translucent tokens are derived from the theme's own colours", () => {
		const vars = themeVars(themeById("nord-frost"));
		expect(vars["--color-red-rgb"]).toBe("136 192 208");
		expect(vars["--color-glow"]).toBe("rgb(136 192 208 / 0.42)");
		expect(vars["--color-glass"]).toBe("rgb(36 42 54 / 0.72)");
	});

	test("every theme has its own name, and its accent is the same colour in both notations", () => {
		expect(new Set(THEMES.map((t) => t.name)).size).toBe(THEMES.length);
		for (const { id, tokens: t } of THEMES) {
			const n = Number.parseInt(t.red.slice(1), 16);
			expect(t.redRgb, id).toBe(`${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`);
		}
	});

	test("the accent stands out from every theme's backgrounds", () => {
		for (const { id, tokens: t } of THEMES) {
			for (const ground of [t.bg, t.surface, t.surface2]) expect(contrast(t.red, ground), `${id} accent on ${ground}`).toBeGreaterThanOrEqual(3);
		}
	});

	test("pastel accents get dark text on top, so solid buttons stay readable", () => {
		for (const id of ["steam-blue", "catppuccin-mocha", "nord-frost", "clean-dark"] as const) {
			expect(themeById(id).tokens.onRed).not.toBe("#ffffff");
		}
	});
});

describe("light themes", () => {
	test("there are light themes and they are flagged as such", () => {
		expect(THEMES.filter((t) => t.scheme === "light").map((t) => t.id)).toEqual(["belteez-paper", "catppuccin-latte", "solarized-light", "everforest-light", "rose-pine-dawn"]);
		expect(themeById("belteez-crimson").scheme).toBe("dark");
	});

	test("a light theme turns Tailwind white into its text colour; a dark one keeps it white", () => {
		expect(themeVars(themeById("belteez-paper"))["--color-white"]).toBe("#1f1519");
		expect(themeVars(themeById("nord-frost"))["--color-white"]).toBe("#ffffff");
	});

	test("a light theme tints recessed strips with its border colour; a dark one keeps them black", () => {
		expect(themeVars(themeById("belteez-paper"))["--color-inset"]).toBe("#d9cec8");
		expect(themeVars(themeById("belteez-crimson"))["--color-inset"]).toBe("#000000");
	});

	test("the green for finished work is readable on every theme's boxes", () => {
		for (const t of THEMES) expect(contrast(themeVars(t)["--color-done"] ?? "", t.tokens.surface), t.id).toBeGreaterThanOrEqual(4.5);
	});

	test("every theme tells the browser its colour scheme", () => {
		for (const t of THEMES) expect(themeVars(t)["color-scheme"], t.id).toBe(t.scheme);
	});

	test("text, muted text and accent-button text are readable on every theme", () => {
		for (const { id, tokens: t } of THEMES) {
			expect(contrast(t.text, t.bg), `${id} text on bg`).toBeGreaterThanOrEqual(7);
			expect(contrast(t.muted, t.surface), `${id} muted on surface`).toBeGreaterThanOrEqual(4.5);
			expect(contrast(t.muted, t.bg), `${id} muted on bg`).toBeGreaterThanOrEqual(4.5);
			// Button labels are bold, uppercase and large: the 3:1 bar for large text.
			expect(contrast(t.onRed, t.red), `${id} text on accent`).toBeGreaterThanOrEqual(3);
		}
	});
});
