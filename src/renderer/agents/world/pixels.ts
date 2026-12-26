/** Small pixel pictures made in code: pools of light, and the theme's colours to paint with. */

export type Rgb = readonly [r: number, g: number, b: number];

/** What the stage takes from the theme. Characters and parcels bring their own colours. */
export type Paint = {
	readonly accent: Rgb;
	readonly text: string;
	readonly muted: string;
	readonly surface: string;
	readonly amber: Rgb;
	readonly isLight: boolean;
};

/** "#rrggbb" or "r g b" as numbers. */
export function rgbOf(color: string): Rgb {
	const text = color.trim();
	if (text.startsWith("#")) {
		const value = Number.parseInt(text.slice(1, 7), 16);
		return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
	}
	const [r = 0, g = 0, b = 0] = (text.match(/[\d.]+/g) ?? []).map(Number);
	return [r, g, b];
}

export function readPaint(): Paint {
	const style = getComputedStyle(document.documentElement);
	const token = (name: string): string => style.getPropertyValue(name).trim();
	return {
		accent: rgbOf(token("--color-red-rgb")),
		text: token("--color-text"),
		muted: token("--color-muted"),
		surface: token("--color-surface"),
		amber: rgbOf(token("--color-amber")),
		isLight: style.colorScheme === "light" || token("color-scheme") === "light",
	};
}

/** The order in which a 4 by 4 patch fills up: neighbouring levels of light mix as a pattern of pixels, not a smooth ramp. */
const PATTERN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const LEVELS = 6;
/** A large pool mixes neighbouring levels as a pattern; a small glow is made of more, finer rings, where a pattern would look like dirt. */
const MIXES_FROM = 60;
const RINGS = 14;

/** How bright a light is at `x`, `y` (from -1 to 1 across it): from 0 to 1, in steps. */
export function lightAt(x: number, y: number, column: number, row: number, mixes: boolean): number {
	const distance = Math.hypot(x, y);
	if (distance >= 1) return 0;
	const levels = mixes ? LEVELS : RINGS;
	const level = (1 - distance) ** (mixes ? 1.6 : 1.9) * levels;
	const threshold = mixes ? ((PATTERN[(row % 4) * 4 + (column % 4)] ?? 0) + 0.5) / 16 : 0.5;
	return (Math.floor(level) + (level % 1 > threshold ? 1 : 0)) / levels;
}

const pools = new Map<string, HTMLCanvasElement>();
/** Colours times sizes stay few; this only guards against a day of switching themes and resizing. */
const MAX_POOLS = 80;

/** A soft ellipse of light, drawn once and kept: its middle is opaque, so the caller sets how strong it is. */
export function poolOfLight(color: Rgb, rx: number, ry: number): HTMLCanvasElement {
	const key = `${color.join()}:${rx}:${ry}`;
	const known = pools.get(key);
	if (known) return known;
	if (pools.size >= MAX_POOLS) pools.clear();
	const canvas = document.createElement("canvas");
	canvas.width = rx * 2;
	canvas.height = ry * 2;
	const context = canvas.getContext("2d");
	if (context) {
		const image = context.createImageData(canvas.width, canvas.height);
		for (let row = 0; row < canvas.height; row += 1) {
			for (let column = 0; column < canvas.width; column += 1) {
				const light = lightAt((column + 0.5) / rx - 1, (row + 0.5) / ry - 1, column, row, rx >= MIXES_FROM);
				const at = (row * canvas.width + column) * 4;
				[image.data[at], image.data[at + 1], image.data[at + 2]] = color;
				image.data[at + 3] = Math.round(light * 255);
			}
		}
		context.putImageData(image, 0, 0);
	}
	pools.set(key, canvas);
	return canvas;
}
