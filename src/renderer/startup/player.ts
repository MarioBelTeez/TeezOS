import { startupAnimationInfo, type StartupRequest } from "../../shared/startup-experience.ts";
import { StartupSound } from "./audio.ts";
import { LoadWatch, pickTier, pixelRatioFor, QUALITY, type Quality } from "./quality.ts";
import { loadAnimation } from "./registry.ts";
import type { StartupScene } from "./scene.ts";
import { showStill } from "./still.ts";

/**
 * Plays one startup animation in the full-screen page: prepares picture and
 * sound together, runs them on one clock, watches the load, and hands over.
 * Whatever goes wrong here, the still logo shows and the app opens.
 */

export type PlayerEvents = {
	/** The first frame is on screen. */
	readonly playing: () => void;
	/** The animation has reached its last pose, or was skipped: the app may take over. */
	readonly done: (skipped: boolean) => void;
	readonly problem: (message: string) => void;
};

/** How long the picture waits for the sound to be made. */
const SOUND_PATIENCE_MS = 900;
const SKIP_FADE_S = 0.16;
/** How long the still logo is shown when it replaces the animation. */
const STILL_MS = 1100;

function graphicsCard(): string | null {
	const probe = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: false });
	if (!probe) return null;
	const info = probe.getExtension("WEBGL_debug_renderer_info");
	const name = String(probe.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : probe.RENDERER));
	probe.getExtension("WEBGL_lose_context")?.loseContext();
	return name;
}

export class StartupPlayer {
	readonly #request: StartupRequest;
	readonly #canvas: HTMLCanvasElement;
	readonly #still: HTMLElement;
	readonly #events: PlayerEvents;
	readonly #sound = new StartupSound();
	readonly #watch = new LoadWatch();
	#scene: StartupScene | null = null;
	#quality: Quality = QUALITY.high;
	#frame = 0;
	#start = 0;
	#last = 0;
	#over = false;
	#disposed = false;
	/** Milliseconds between frames, for the performance report. */
	readonly frames: number[] = [];

	constructor(request: StartupRequest, canvas: HTMLCanvasElement, still: HTMLElement, events: PlayerEvents) {
		this.#request = request;
		this.#canvas = canvas;
		this.#still = still;
		this.#events = events;
	}

	async play(): Promise<void> {
		if (this.#request.still) {
			this.#showStill();
			return;
		}
		try {
			const card = graphicsCard();
			if (card === null) throw new Error("WebGL 2 is not available");
			this.#quality = QUALITY[pickTier(card, navigator.hardwareConcurrency || 4)];
			const animation = await loadAnimation(this.#request.animation);
			if (this.#disposed) return;
			this.#canvas.addEventListener("webglcontextlost", this.#lost);
			this.#scene = animation.createScene({ canvas: this.#canvas, quality: this.#quality, background: this.#request.background });
			this.resize();
			await Promise.all([this.#scene.prepare(), this.#request.volume > 0 ? this.#sound.prepare(animation, SOUND_PATIENCE_MS) : null]);
			if (this.#disposed || this.#over) return;
			this.#scene.draw(0);
			this.#start = performance.now() + this.#sound.start(this.#request.volume);
			this.#last = performance.now();
			this.#events.playing();
			this.#frame = requestAnimationFrame(this.#tick);
		} catch (error) {
			this.#fail(error);
		}
	}

	readonly #tick = (): void => {
		if (this.#disposed || !this.#scene) return;
		const now = performance.now();
		const gap = now - this.#last;
		this.#last = now;
		const t = Math.max(0, (now - this.#start) / 1000);
		try {
			if (!this.#over) {
				if (this.frames.length < 2000) this.frames.push(gap);
				if (this.#watch.frame(gap)) this.resize();
			}
			this.#scene.draw(t);
		} catch (error) {
			this.#fail(error);
			return;
		}
		if (!this.#over && t >= startupAnimationInfo(this.#request.animation).duration) this.#finish(false);
		this.#frame = requestAnimationFrame(this.#tick);
	};

	resize(): void {
		const { innerWidth: width, innerHeight: height, devicePixelRatio } = window;
		if (width > 0 && height > 0) this.#scene?.resize(width, height, pixelRatioFor(width, height, devicePixelRatio, this.#quality, this.#watch.scale));
	}

	/** The sound goes at once; the app shows if it is ready, else the still logo until it is (main.ts). */
	skip(): void {
		if (this.#over || this.#disposed) return;
		this.#sound.stop(SKIP_FADE_S);
		this.#finish(true);
	}

	/** After a skip, while the app is still loading. */
	hold(): void {
		showStill(this.#still, this.#request.background, 220);
	}

	/** The window is fading out: what is left of the sound goes with it. */
	leave(milliseconds: number): void {
		this.#sound.stop(milliseconds / 1000);
	}

	#finish(skipped: boolean): void {
		if (this.#over) return;
		this.#over = true;
		this.#events.done(skipped);
	}

	#showStill(): void {
		showStill(this.#still, this.#request.background, 260);
		this.#events.playing();
		setTimeout(() => this.#finish(false), STILL_MS);
	}

	readonly #lost = (event: Event): void => {
		event.preventDefault();
		this.#fail(new Error("The graphics card stopped responding"));
	};

	#fail(error: unknown): void {
		if (this.#disposed) return;
		this.#events.problem(error instanceof Error ? error.message : String(error));
		cancelAnimationFrame(this.#frame);
		this.#sound.stop(SKIP_FADE_S);
		this.#release();
		this.#showStill();
	}

	#release(): void {
		this.#canvas.removeEventListener("webglcontextlost", this.#lost);
		const scene = this.#scene;
		this.#scene = null;
		try {
			scene?.dispose();
		} catch {
			// Half built: its context goes with the page.
		}
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		cancelAnimationFrame(this.#frame);
		this.#sound.dispose();
		this.#release();
	}
}
