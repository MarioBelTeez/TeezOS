import type { CharacterSettings } from "../../../shared/agent-characters.ts";
import type { Arrangement } from "./layout.ts";
import { eventsBetween } from "./events.ts";
import type { Member } from "./members.ts";
import { randomFrom } from "./motion.ts";
import { usePace } from "./pace.ts";
import { readPaint, type Paint } from "./pixels.ts";
import { BLEED, drawBehind, drawInFront, type Scene } from "./renderer.ts";
import { Show } from "./show.ts";
import { loadSprites, type Sprites } from "./sprites.ts";

/**
 * Runs one stage: keeps its clock, draws it as often as there is something to
 * see and no more, and stops altogether while nobody can see it. It listens
 * to the agents and never answers, so nothing here can hold up their work.
 */

/** Between two drawn frames while the stage only breathes and works: the rate its sprites are drawn for. */
const CALM_MS = 100;
/** The computer slept, or the window was held up: carry on from now instead of catching up. */
const MAX_GAP_MS = 1200;

/** One look at a scene: who is in it, where they stand and who waits for the user. */
export type Look = {
	readonly characters: CharacterSettings;
	readonly members: readonly Member[];
	readonly arrangement: Arrangement;
	readonly asking: ReadonlySet<string>;
	/** Whether the tree already had an agent at the look before. */
	readonly known: (id: string) => boolean;
};

export class Engine {
	/** The window the stage is in: only its own frames keep coming while the main one is minimised. */
	readonly #win: Window & typeof globalThis;
	readonly #canvases: readonly HTMLCanvasElement[];
	readonly #behind: CanvasRenderingContext2D | null;
	readonly #front: CanvasRenderingContext2D | null;
	readonly #sprites: Sprites;
	readonly #show: Show;
	#paint: Paint = readPaint();
	#look: Look | null = null;
	#selected: string | null = null;
	#awake = false;
	#clock = 0;
	#readAt = 0;
	#frame: number | null = null;
	readonly #unsubscribe: () => void;
	#timer: ReturnType<Window["setTimeout"]> | null = null;

	/** Nothing was shown yet. */
	get isNew(): boolean {
		return this.#look === null;
	}

	/** One canvas goes behind the names, the other in front of them. */
	constructor(behind: HTMLCanvasElement, front: HTMLCanvasElement, win: Window & typeof globalThis) {
		this.#win = win;
		this.#canvases = [behind, front];
		this.#behind = behind.getContext("2d");
		this.#front = front.getContext("2d");
		this.#sprites = loadSprites(() => this.#awake && this.#draw());
		this.#show = new Show(this.#sprites.atlas, randomFrom(Date.now()));
		this.#unsubscribe = usePace.subscribe((next, previous) => {
			if (next.rate === previous.rate) return;
			this.#readAt = performance.now();
			this.#wake();
		});
	}

	/**
	 * Shows a new look. The first one, and any that comes while the stage is out
	 * of sight, is simply how things are; the ones after it play what changed.
	 */
	show(look: Look): void {
		const before = this.#look;
		this.#look = look;
		if (!this.#awake) return;
		this.#resize(look.arrangement);
		this.#tick();
		const plays = before !== null;
		const events = plays ? eventsBetween(before.members, look.members, look.known) : [];
		this.#show.update(look.members, look.asking, events, look.arrangement.spots, this.#clock, Date.now(), look.characters);
		if (!plays) this.#show.settle(this.#clock);
		// A resized panel moves everyone at once; walking there would lag behind the edge.
		else if (before.arrangement.width !== look.arrangement.width) this.#show.land();
		this.#wake();
	}

	/** On screen or not. Coming back shows the present; what happened meanwhile is over. */
	setAwake(awake: boolean): void {
		if (awake === this.#awake) return;
		this.#awake = awake;
		if (!awake) {
			this.#stop();
			return;
		}
		this.#readAt = performance.now();
		if (this.#look) {
			const { members, asking, arrangement } = this.#look;
			this.#resize(arrangement);
			this.#show.update(members, asking, [], arrangement.spots, this.#clock, Date.now(), this.#look.characters);
		}
		this.#show.settle(this.#clock);
		this.#wake();
	}

	setReduced(reduced: boolean): void {
		if (this.#show.reduced === reduced) return;
		this.#show.reduced = reduced;
		this.#show.settle(this.#clock);
		this.#wake();
	}

	setSelected(id: string | null): void {
		if (this.#selected === id) return;
		this.#selected = id;
		this.#wake();
	}

	repaint(): void {
		this.#paint = readPaint();
		this.#wake();
	}

	greet(id: string): void {
		this.#tick();
		this.#show.greet(id, this.#clock);
		this.#wake();
	}

	dispose(): void {
		this.#unsubscribe();
		this.#awake = false;
		this.#stop();
	}

	#resize({ width, height }: Arrangement): void {
		const tall = height + BLEED;
		for (const canvas of this.#canvases) {
			// Setting either one clears the canvas, so only when it changed; #wake draws it again in the same breath.
			if (canvas.width !== width) canvas.width = width;
			if (canvas.height !== tall) canvas.height = tall;
		}
	}

	/** Reads the clock and moves the show on to it. */
	#tick(): void {
		const now = performance.now();
		const gap = this.#readAt === 0 ? 0 : now - this.#readAt;
		this.#readAt = now;
		const ms = gap * usePace.getState().rate;
		this.#clock += ms;
		if (gap > MAX_GAP_MS && this.#show.activity(this.#clock) === "busy") this.#show.settle(this.#clock);
		this.#show.step(this.#clock, ms);
	}

	#draw(): void {
		if (!this.#behind || !this.#front || !this.#look) return;
		const { width, height } = this.#look.arrangement;
		const scene: Scene = { show: this.#show, sprites: this.#sprites, paint: this.#paint, width, height, selected: this.#selected, now: this.#clock };
		drawBehind(this.#behind, scene);
		drawInFront(this.#front, scene);
	}

	#stop(): void {
		if (this.#frame !== null) this.#win.cancelAnimationFrame(this.#frame);
		if (this.#timer !== null) (this.#win as Window).clearTimeout(this.#timer);
		this.#frame = null;
		this.#timer = null;
	}

	/** Draws now and goes on from there, whatever it was waiting for. */
	#wake(): void {
		this.#stop();
		if (!this.#awake) return;
		this.#draw();
		this.#next();
	}

	/** Still means still: no timer runs until the next look, a pointer or the theme wakes the stage. */
	#next(): void {
		if (usePace.getState().rate === 0) return;
		const run = (): void => {
			this.#frame = null;
			this.#timer = null;
			this.#tick();
			this.#draw();
			this.#next();
		};
		const activity = this.#show.activity(this.#clock);
		if (activity === "busy") {
			this.#frame = this.#win.requestAnimationFrame(run);
		} else if (activity === "calm") {
			this.#timer = (this.#win as Window).setTimeout(run, CALM_MS);
		}
	}
}
