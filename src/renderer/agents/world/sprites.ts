import { ATLAS } from "./atlas.ts";
import type { Atlas, CastId } from "./cast.ts";
import castUrl from "./cast.png";

/**
 * The drawings, loaded once for all stages, in a few shades: two agents on
 * the same model are the same character, and a slight turn of its colours is
 * enough to follow one of them with the eye.
 */

export type Sprites = {
	readonly atlas: Atlas;
	/** The sheet as it was drawn; null while it loads. */
	readonly image: CanvasImageSource | null;
	/** The sheet in one of a character's shades. */
	readonly shade: (cast: CastId, seed: number) => CanvasImageSource | null;
};

/** Degrees round the colour wheel. Only as far as every character keeps its own colour. */
const SHADES = [0, -9, 7];

let sheet: HTMLImageElement | null = null;
let loaded = false;
const shades = new Map<number, HTMLCanvasElement>();
const waiting = new Set<() => void>();

function load(): void {
	if (sheet) return;
	sheet = new Image();
	sheet.onload = () => {
		loaded = true;
		for (const ready of waiting) ready();
		waiting.clear();
	};
	sheet.src = castUrl;
}

function shadeOf(image: HTMLImageElement, degrees: number): CanvasImageSource {
	if (degrees === 0) return image;
	const known = shades.get(degrees);
	if (known) return known;
	const canvas = document.createElement("canvas");
	canvas.width = image.width;
	canvas.height = image.height;
	const context = canvas.getContext("2d");
	if (!context) return image;
	context.filter = `hue-rotate(${degrees}deg)`;
	context.drawImage(image, 0, 0);
	shades.set(degrees, canvas);
	return canvas;
}

/** `onReady` runs once the drawings are there, if they are not yet. */
export function loadSprites(onReady: () => void): Sprites {
	load();
	if (!loaded) waiting.add(onReady);
	return {
		atlas: ATLAS,
		get image() {
			return loaded ? sheet : null;
		},
		// The orchestrator is the only one of its kind on a stage and stays as it is.
		shade: (cast, seed) => (loaded && sheet ? shadeOf(sheet, cast === "orchestrator" ? 0 : (SHADES[seed % SHADES.length] ?? 0)) : null),
	};
}
