/** How much a startup animation may draw. Picked once from the graphics card, then lowered if frames come late. */

export type QualityTier = "low" | "medium" | "high";

export type Quality = {
	readonly tier: QualityTier;
	/** Multiplies particle and segment counts. */
	readonly detail: number;
	/** At most this many pixels are drawn, whatever the screen has. */
	readonly maxPixels: number;
	/** Multisampling for the scene's render target. */
	readonly samples: number;
	readonly bloom: boolean;
};

export const QUALITY: Readonly<Record<QualityTier, Quality>> = {
	low: { tier: "low", detail: 0.35, maxPixels: 1280 * 720, samples: 0, bloom: false },
	medium: { tier: "medium", detail: 0.65, maxPixels: 1920 * 1200, samples: 2, bloom: true },
	high: { tier: "high", detail: 1, maxPixels: 3840 * 2160, samples: 4, bloom: true },
};

/** `renderer` is WebGL's name for the card; `cores` the processor's. */
export function pickTier(renderer: string, cores: number): QualityTier {
	const name = renderer.toLowerCase();
	if (/swiftshader|llvmpipe|software|basic render/.test(name)) return "low";
	if (/nvidia|geforce|quadro|radeon rx|radeon pro|arc\(tm\) [ab]|apple m\d/.test(name)) return /\b(gt|mx) ?\d{3}\b|gtx [6-9]\d\d\b/.test(name) ? "medium" : "high";
	return cores >= 6 ? "medium" : "low";
}

/** Device pixels per CSS pixel: the screen's own, within the quality's limit and the load's `scale`. */
export function pixelRatioFor(width: number, height: number, deviceRatio: number, quality: Quality, scale = 1): number {
	const limit = Math.sqrt(quality.maxPixels / Math.max(1, width * height));
	return Math.max(0.35, Math.min(deviceRatio, limit) * scale);
}

/** Frames looked at before deciding. */
const WINDOW = 14;
/** Slower than about 48 frames a second. */
const SLOW_MS = 21;

/** Watches frame times while an animation plays; says when to draw fewer pixels, at most three times. */
export class LoadWatch {
	#times: number[] = [];
	#scale = 1;

	get scale(): number {
		return this.#scale;
	}

	/** True when the scale has just gone down. */
	frame(milliseconds: number): boolean {
		// A single long gap is the system (a window opening), not the drawing.
		if (milliseconds > 250) return false;
		this.#times.push(milliseconds);
		if (this.#times.length < WINDOW) return false;
		const sorted = [...this.#times].sort((a, b) => a - b);
		this.#times = [];
		if ((sorted[WINDOW >> 1] ?? 0) <= SLOW_MS || this.#scale <= 0.45) return false;
		this.#scale *= 0.75;
		return true;
	}
}
