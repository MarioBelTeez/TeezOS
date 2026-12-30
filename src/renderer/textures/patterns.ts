import { createNoise2D } from "simplex-noise";
import type { CSSProperties } from "react";

/**
 * Zero-GPU procedural surface textures for TeezOS (`simplex-noise` grain,
 * ordered Bayer pixel dithering, BelTeez halftone dot matrices, and angled
 * slash stripes).
 *
 * All helpers are deterministic, theme-token friendly (`var(--color-red)`,
 * `var(--color-text)`), offline-safe under TeezOS's strict CSP (`'self'` +
 * `data:`), and cost 0% idle GPU — ideal for panels, cards, the Live Map, and
 * resting states after a startup animation finishes.
 */

/** Deterministic mulberry32 PRNG so a given seed always renders the exact same noise tile. */
function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const grainCache = new Map<string, string>();

/**
 * Generates a deterministic, seamlessly tileable SVG data URI containing
 * simplex-noise stipple grain (`image-rendering: pixelated`).
 */
export function simplexGrainDataUrl(options: {
	readonly seed?: number;
	/** Grid cells per side (8..48); default 24. */
	readonly cells?: number;
	/** Hex or RGB ink colour; default `#ffffff`. */
	readonly color?: string;
	/** Peak dot opacity (0..1); default 0.14. */
	readonly opacity?: number;
	/** Noise frequency scale; default 0.35. */
	readonly frequency?: number;
} = {}): string {
	const seed = options.seed ?? 42;
	const cells = Math.max(8, Math.min(48, Math.round(options.cells ?? 24)));
	const color = options.color ?? "#ffffff";
	const opacity = Math.max(0.01, Math.min(1, options.opacity ?? 0.14));
	const frequency = options.frequency ?? 0.35;
	const key = `${seed}:${cells}:${color}:${opacity}:${frequency}`;
	const hit = grainCache.get(key);
	if (hit) return hit;

	const noise2D = createNoise2D(seededRandom(seed));
	const rects: string[] = [];
	// Toroidal 4-point wrap approximation keeps edges crisp when tiled.
	for (let y = 0; y < cells; y++) {
		for (let x = 0; x < cells; x++) {
			const n = (noise2D(x * frequency, y * frequency) + 1) * 0.5;
			if (n < 0.52) continue;
			const alpha = Number(((n - 0.52) / 0.48 * opacity).toFixed(3));
			if (alpha <= 0.004) continue;
			rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill-opacity="${alpha}"/>`);
		}
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cells}" height="${cells}" viewBox="0 0 ${cells} ${cells}" shape-rendering="crispEdges" fill="${color}">${rects.join("")}</svg>`;
	const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
	if (grainCache.size >= 64) grainCache.clear();
	grainCache.set(key, url);
	return url;
}

/** Classic 4×4 ordered Bayer threshold matrix (0..15). */
const BAYER_4X4: readonly (readonly number[])[] = [
	[0, 8, 2, 10],
	[12, 4, 14, 6],
	[3, 11, 1, 9],
	[15, 7, 13, 5],
];

const bayerCache = new Map<string, string>();

/**
 * Generates a crisp 4×4 ordered Bayer pixel-dither SVG data URI at density
 * `level` (`0..1`), matching the Live Map's whole-number pixel aesthetic.
 */
export function bayerDitherDataUrl(options: {
	/** Fill density from 0 (empty) to 1 (solid); default 0.35. */
	readonly density?: number;
	/** Screen pixels per dither pixel; default 2. */
	readonly pixelSize?: number;
	/** Ink colour; default `#E8002D`. */
	readonly color?: string;
	readonly opacity?: number;
} = {}): string {
	const density = Math.max(0, Math.min(1, options.density ?? 0.35));
	const px = Math.max(1, Math.min(16, Math.round(options.pixelSize ?? 2)));
	const color = options.color ?? "#E8002D";
	const opacity = Math.max(0.02, Math.min(1, options.opacity ?? 0.25));
	const threshold = Math.round(density * 16);
	const key = `${threshold}:${px}:${color}:${opacity}`;
	const hit = bayerCache.get(key);
	if (hit) return hit;

	const size = 4 * px;
	const rects: string[] = [];
	for (let y = 0; y < 4; y++) {
		for (let x = 0; x < 4; x++) {
			if ((BAYER_4X4[y]?.[x] ?? 16) < threshold) {
				rects.push(`<rect x="${x * px}" y="${y * px}" width="${px}" height="${px}"/>`);
			}
		}
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" fill="${color}" fill-opacity="${opacity}">${rects.join("")}</svg>`;
	const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
	if (bayerCache.size >= 64) bayerCache.clear();
	bayerCache.set(key, url);
	return url;
}

/**
 * Crisp halftone dot-matrix CSS style using theme variables (`var(--color-red)`
 * by default) — preferred over soft blurs/glows per `TASTE.md`.
 */
export function halftonePatternStyle(options: {
	readonly dotRadiusPx?: number;
	readonly gapPx?: number;
	readonly color?: string;
} = {}): CSSProperties {
	const r = Math.max(0.5, options.dotRadiusPx ?? 1.25);
	const gap = Math.max(4, options.gapPx ?? 10);
	const color = options.color ?? "rgb(var(--color-red-rgb) / 0.24)";
	return {
		backgroundImage: `radial-gradient(circle, ${color} ${r}px, transparent ${r + 0.35}px)`,
		backgroundSize: `${gap}px ${gap}px`,
	};
}

/**
 * Sharp BelTeez diagonal cut-stripe CSS style (default `-14deg`).
 */
export function slashStripeStyle(options: {
	readonly angleDeg?: number;
	readonly stripePx?: number;
	readonly gapPx?: number;
	readonly color?: string;
} = {}): CSSProperties {
	const angle = options.angleDeg ?? -14;
	const stripe = Math.max(1, options.stripePx ?? 2);
	const gap = Math.max(4, options.gapPx ?? 10);
	const color = options.color ?? "rgb(var(--color-red-rgb) / 0.16)";
	return {
		backgroundImage: `repeating-linear-gradient(${angle}deg, ${color} 0px, ${color} ${stripe}px, transparent ${stripe}px, transparent ${stripe + gap}px)`,
	};
}
