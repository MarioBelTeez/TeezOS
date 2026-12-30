import { clamp01, easeIn, easeOut, mix, pulse, seededRandom, settle, smooth, span } from "../../timeline.ts";
import type { Batch } from "./batch.ts";
import { CUES as C } from "./cues.ts";
import { FLOOR, roomFor, spring, VIEW_HEIGHT, WINDOW, wobble, worldTime, type LogoState } from "./motion.ts";
import type { Stance } from "./puppet.ts";
import type { StickerId } from "./stickers.ts";

/** Everything that flies, floats, pops up or is written around Mochi. */

const TAU = Math.PI * 2;

type Speck = { readonly id: StickerId; readonly angle: number; readonly speed: number; readonly size: number; readonly spin: number; readonly late: number; readonly paint: readonly [number, number, number] };

const PARTY: readonly StickerId[] = ["heart", "star", "paper", "sparkle", "paper", "lavender", "ribbon", "pixelHeart", "paper", "blueStar", "sparkle", "flower", "strawberry", "ribbon", "cat", "paper", "cherries", "mint", "note", "dot"];
const PAPERS = [[1, 0.52, 0.75], [0.79, 0.7, 1], [0.62, 0.86, 1], [1, 0.85, 0.42], [1, 0.8, 0.7]] as const;
const PLAIN = [1, 1, 1] as const;

function party(count: number, seed: number): Speck[] {
	const random = seededRandom(seed);
	return Array.from({ length: count }, (_, i) => {
		const id = PARTY[i % PARTY.length]!;
		const flat = id === "paper" || id === "ribbon" || id === "dot";
		return {
			id, angle: random() * TAU, speed: 0.25 + 0.85 * Math.sqrt(random()), spin: (random() - 0.5) * (flat ? 9 : 1.6), late: random() * 0.05,
			size: (id === "dot" ? 0.35 : flat ? 0.95 : id === "sparkle" ? 1.1 : 1.35) * (0.7 + 0.8 * random()),
			paint: flat ? PAPERS[Math.floor(random() * PAPERS.length)]! : PLAIN,
		};
	});
}

/** Things that live in the background: across (-1 to 1), up, how near, which. */
type Floater = { readonly id: StickerId; readonly x: number; readonly y: number; readonly size: number; readonly drift: number; readonly phase: number };

const LIVING: readonly StickerId[] = ["cloud", "miniWindow", "bubble", "cat", "cloud", "pixelHeart", "strawberry", "bubble", "loader", "cloud", "miniWindow", "star", "cherries", "bubble", "pixels", "cloud", "lavender", "miniWindow", "flower", "cat", "bubble"];
const BASE_SIZE: Readonly<Partial<Record<StickerId, number>>> = { cloud: 5.2, miniWindow: 3.1, bubble: 1.9, cat: 1.9, loader: 1.8 };

function living(): Floater[] {
	const random = seededRandom(77);
	return LIVING.map((id, i) => ({
		id, x: (i % 2 ? 1 : -1) * (0.5 + 0.52 * ((i * 0.7549) % 1)), y: ((i * 0.5698) % 1) * 2 - 1,
		size: (BASE_SIZE[id] ?? 1.6) * (0.75 + 0.55 * random()), drift: 0.5 + random(), phase: random() * TAU,
	}));
}

/** Pops up at `at` like a soap bubble, and shrinks away before `until`. */
const pop = (t: number, at: number, until: number, frequency = 3.8, damping = 0.34): number => (t <= at || t >= until ? 0 : spring(t, at, frequency, damping) * (1 - easeIn(span(t, until - 0.1, until), 2)));

export class Show {
	readonly #first: readonly Speck[];
	readonly #last: readonly Speck[];
	readonly #poof = party(14, 5);
	readonly #floaters = living();

	constructor(detail: number) {
		this.#first = party(Math.round(70 + 90 * detail), 11);
		this.#last = party(Math.round(110 + 190 * detail), 23);
	}

	#burst(batch: Batch, specks: readonly Speck[], t: number, at: number, x: number, y: number, power: number, life: number, near: number): void {
		for (const s of specks) {
			const age = t - at - s.late;
			if (age <= 0 || age >= life) continue;
			// Thrown hard, held back by the air, then falling slowly.
			const far = s.speed * power * (1 - Math.exp(-age * 7)), size = s.size * near * easeOut(age / 0.12) * (1 - easeIn(span(age, life * 0.62, life), 2));
			const flutter = 0.35 * Math.sin(age * 7 + s.angle * 5);
			const flat = s.id === "paper";
			batch.put(
				s.id, x + Math.cos(s.angle) * far * 1.25 + flutter, y + Math.sin(s.angle) * far - 5.2 * age * age * (0.4 + s.speed) + 0.6 * age, size,
				(flat ? s.angle : 0.35 * Math.sin(s.angle * 3)) + s.spin * age, 1, flat ? 0.25 + 0.75 * Math.abs(Math.cos(age * 8 + s.angle)) : 1, s.paint[0], s.paint[1], s.paint[2],
			);
		}
	}

	#puffs(batch: Batch, t: number, at: number, x: number, y: number, size: number): void {
		const k = span(t, at, at + 0.26);
		if (k <= 0 || k >= 1) return;
		for (let i = 0; i < 7; i++) {
			const a = (i / 7) * TAU + 0.4, far = size * (0.8 + 0.8 * easeOut(k));
			batch.put("puff", x + Math.cos(a) * far * 1.2, y + Math.sin(a) * far * 0.8, size * 0.62 * (1 - k * k), a + k, 1);
		}
	}

	/** Behind Mochi and the logo. */
	back(batch: Batch, t: number, aspect: number, logo: LogoState): void {
		const wide = (VIEW_HEIGHT / 2) * aspect, room = roomFor(aspect), now = worldTime(t);
		const up = (y: number): number => FLOOR + (y - FLOOR) * room;
		const here = smooth(t, C.jump + 0.1, C.jump + 0.4) * (1 - smooth(t, C.fill - 0.1, C.fill)) + spring(t, C.burst + 0.03, 3, 0.45);
		const quiet = t > C.shock && t < C.dive ? 0.35 : t > C.dive && t < C.catch ? 0 : 1;
		if (t < C.clear) {
			for (const [i, f] of this.#floaters.entries()) {
				const rise = ((f.y + 1) / 2 + now * 0.035 * f.drift) % 1;
				const x = f.x * wide + Math.sin(now * f.drift + f.phase) * 0.5 - (t > C.burst ? 0 : (now - 2) * 0.35 * f.drift);
				const burst = pulse(t, C.burst, 0.05, 0.2) * 2.5;
				batch.put(f.id, x * (1 + burst * 0.06), mix(-13, 13, rise), f.size * here * (1 + 0.05 * Math.sin(now * 3 + i)), 0.16 * Math.sin(now * 1.3 * f.drift + f.phase) + (f.id === "loader" ? now * 4 : 0), quiet * (f.id === "cloud" ? 0.92 : 0.96));
			}
		}
		// The circle she draws her magic from.
		const cast = spring(t, C.magic + 0.02, 2.4, 0.42);
		if (t > C.magic && t < C.burst) {
			const beat = 1 + 0.03 * Math.sin((t - C.magic) * 22) + 0.4 * easeIn(span(t, C.push, C.burst), 2), y = up(-0.6), size = 23 * room * cast * beat;
			batch.put("glow", 0, y, size * 1.5, 0, 0.75 * clamp01(cast));
			batch.put("circle", 0, y, size, (t - C.magic) * 1.5, 0.95, 1, 1, 0.98, 0.86);
			batch.put("inner", 0, y, size, -(t - C.magic) * 2.3, 0.95, 1, 1, 0.9, 0.97);
			for (let i = 0; i < 26; i++) {
				const life = (t * (1.3 + (i % 5) * 0.16) + i * 0.381) % 1, a = i * 2.399 + life * 1.8, r = mix(13, 2.4, life * life) * room;
				batch.put(i % 3 === 0 ? "heart" : i % 3 === 1 ? "star" : "pixels", Math.cos(a) * r, y + Math.sin(a) * r * 0.86, 1.15 * room * Math.sin(Math.PI * life) * clamp01(cast), a * 2);
			}
		}
		// Her window, with the logo in it until it slides out.
		if (t > C.present && t < C.dive + 0.12) {
			const k = pop(t, C.present + 0.03, C.dive + 0.12, 3.4, 0.36), slide = easeIn(span(t, C.slip, C.shock), 2);
			batch.put("window", (WINDOW.x - 0.2 * slide) * room, up(WINDOW.y + 0.14 * Math.sin(now * 7)), 11.8 * k * room, 0.05 * Math.sin(now * 4) - 0.2 * slide - 0.12 * settle(t, C.present, 3, 0.3) * (1 - slide), 1);
		}
		if (t >= C.burst) {
			const shown = 1 - smooth(t, C.wipe, C.clear - 0.1);
			batch.put("glow", 0, logo.y, 27, 0, 0.8 * shown * smooth(t, C.burst, C.burst + 0.1));
			this.#burst(batch, this.#last, t, C.burst, 0, 0, 20, 1.15, 1.25);
		}
		this.#burst(batch, this.#first, t, C.jump + 0.05, 0, up(-1), 17.5, 1.1, 1.1);
	}

	/** In front of everything. */
	front(batch: Batch, t: number, aspect: number, logo: LogoState, s: Stance): void {
		const room = roomFor(aspect), now = worldTime(t), wide = (VIEW_HEIGHT / 2) * aspect;
		const up = (y: number): number => FLOOR + (y - FLOOR) * room;
		// She is still small and new here: a tap, a tap, and an "!".
		for (const [at, x, y, turn] of [[C.knock1, -3.6, 0.9, 0.12], [C.knock2, 3.1, 2.1, -0.1]] as const) {
			const k = t - at;
			if (k > 0 && k < 0.42) batch.put("knock", x + (x < 0 ? -2.3 : 2.4) * room, y + 1.9 + k * 1.2, 3.1 * spring(t, at, 4.4, 0.35), turn, 0.9 * (1 - span(k, 0.22, 0.42)));
		}
		const bang = pop(t, C.notice + 0.02, C.jump + 0.02, 4.6, 0.3);
		if (bang > 0) {
			batch.put("bang", 6.1 * room, up(3.4), 3.4 * bang * room, -0.2 + 0.2 * wobble(t, C.notice, 5, 0.2), 1);
			batch.put("shards", -6.3 * room, up(2.2), 2.1 * bang * room, 0.75);
		}
		// Hello!
		const hello = pop(t, C.hello, C.wink + 0.04, 3.6, 0.33);
		if (hello > 0) {
			const x = Math.max(-8.2 * room, -wide + 6.1 * room);
			batch.put("hello", x, up(5.4) + 0.12 * Math.sin(now * 6), 11.6 * hello * room, -0.04 + 0.05 * wobble(t, C.hello, 4, 0.2));
		}
		// A wink sends a star and a few hearts.
		if (t > C.wink && t < C.present + 0.1) {
			const k = span(t, C.wink + 0.04, C.present + 0.1), x = s.x + 2.6 * room, y = up(3.9);
			for (let i = 0; i < 4; i++) {
				const own = span(k, i * 0.12, 0.7 + i * 0.1);
				if (own > 0 && own < 1) batch.put(i ? "heart" : "star", x + (2.4 + i * 1.7) * easeOut(own) * room, y + (1.6 + 1.5 * Math.sin(i * 2.1 + 1)) * easeOut(own) * room, (i ? 1.7 : 2.6) * Math.sin(Math.PI * own ** 0.6) * room, own * 2 - i * 0.4);
			}
		}
		this.#puffs(batch, t, C.wink, s.x, up(-1), 7 * room);
		this.#puffs(batch, t, C.present, 5.6 * room, up(-1), 7 * room);
		this.#puffs(batch, t, C.magic, 0, up(-4), 7 * room);
		// Glints on the thing she is so proud of.
		if (t > C.present + 0.08 && t < C.slip + 0.04) for (let i = 0; i < 3; i++) {
			const k = ((t - C.present) * 3.1 + i * 0.37) % 1;
			batch.put("sparkle", (WINDOW.x + [-4.6, 3.6, 4.9][i]!) * room, up(WINDOW.y + [2.4, -2.5, 2.7][i]!), 1.9 * Math.sin(Math.PI * k) * room, k);
		}
		// Oh no.
		const gasp = pop(t, C.shock, C.dive + 0.04, 6, 0.3);
		if (gasp > 0) {
			batch.put("gasp", Math.max(-7.8 * room, -wide + 4.6 * room), up(-3.6), 9.4 * gasp * room, 0.03 * Math.sin(t * 150));
			batch.put("drop", 9.6 * room, up(6.4 - 1.5 * easeIn(span(t, C.shock + 0.04, C.dive), 1.5)), 3.3 * spring(t, C.shock + 0.04, 4.4, 0.35) * room, -0.16);
		}
		if (t > C.dive && t < C.catch) for (let i = 0; i < 4; i++) {
			const k = (t * 6 + i * 0.25) % 1;
			batch.put("puff", s.x + (6.6 + k * 4 + i) * room, s.y + (2.4 + i * 0.8) * room, 2.3 * (1 - k) * room, i + k);
		}
		if (t > C.catch && t < C.catch + 0.3) {
			const k = span(t, C.catch, C.catch + 0.3);
			for (let i = 0; i < 10; i++) {
				const a = (i / 10) * TAU + 0.2;
				batch.put("dash", logo.x + Math.cos(a) * (4.4 + 3.6 * easeOut(k)) * room, logo.y + Math.sin(a) * (3.9 + 3.2 * easeOut(k)) * room, 2.8 * (1 - k) * room, a, 1);
			}
		}
		// Phew: a drop on her forehead and a small cloud of breath.
		const relief = pop(t, C.sigh, C.magic + 0.02, 4, 0.4);
		if (relief > 0) {
			batch.put("drop", s.x + 2.5 * room, s.y + (6 - (t - C.sigh) * 2) * room, 1.6 * relief * room, -0.3);
			batch.put("puff", s.x + (3.4 + (t - C.sigh) * 6) * room, s.y + 2 * room, 1.6 * relief * room, 0.3, 0.95);
		}
		// The logo soaks up light, until it flies at you.
		if (t > C.magic + 0.1 && t < C.fill) {
			const k = smooth(t, C.magic + 0.1, C.push);
			for (let i = 0; i < 6; i++) {
				const own = (t * 2.6 + i / 6) % 1;
				batch.put("sparkle", logo.x + Math.cos(i * 2.4) * 3.3 * room, logo.y + Math.sin(i * 2.4) * 2.9 * room, 2 * k * Math.sin(Math.PI * own) * room, own * 1.5);
			}
			if (t > C.open) for (const side of [-1, 1]) batch.put("sparkle", side * 2.2 * room, up(4.9), 2.6 * Math.sin(Math.PI * span(t, C.open, C.push + 0.04)) * room, t * 5);
		}
		const heave = pop(t, C.push - 0.01, C.fill + 0.12, 5, 0.34);
		if (heave > 0) batch.put("heave", 0, up(7.6), 12 * heave * room, 0.02 * Math.sin(t * 90));

		if (t < C.burst) return;
		// Ta-dah, a crown for her trouble, and a heart for you.
		const bye = 1 - smooth(t, C.duck, C.duck + 0.12);
		const tada = pop(t, C.burst + 0.08, C.heart + 0.02, 3.4, 0.32);
		if (tada > 0) batch.put("tada", aspect < 1.15 ? 0 : Math.max(-10.2, -wide + 5.2), aspect < 1.15 ? -9.6 : 5.4, 9.8 * tada * Math.min(1, aspect / 0.7), 0.12 + 0.03 * Math.sin(t * 9));
		if (t > C.crown && t < C.ears2) {
			// It drops between her ears, and hops off when she hides.
			const drop = settle(t, C.crown, 2.6, 0.3), hop = Math.abs(Math.sin((t - C.crown) * 9)) * 0.16, off = span(t, C.duck, C.ears2);
			const turn = -s.muscles.head * 0.8 - 0.1;
			batch.put("crown", s.x + 0.35 - turn * 2 + off * 2.4, logo.y + 12.05 * logo.squash + 4.5 * drop + hop + 1.6 * Math.sin(off * 2.4), 2.3 * easeOut(span(t, C.crown, C.crown + 0.08)) * (1 - off * off), turn + 0.3 * drop - off * 2);
		}
		for (let i = 0; i < 9; i++) {
			const own = (t * 1.7 + i * 0.391) % 1, a = i * 2.399;
			batch.put("sparkle", Math.cos(a) * (5.4 + (i % 3)), logo.y + Math.sin(a) * (4.6 + (i % 2)), 1.7 * Math.sin(Math.PI * own) * bye * smooth(t, C.lean, C.lean + 0.2), own);
		}
		if (t > C.heart + 0.06 && t < C.wipe) {
			// From her fingers up to the glass, growing all the way.
			const k = span(t, C.heart + 0.06, C.wipe), far = smooth(k, 0, 1);
			const x = mix(-2.75, 0, far) + Math.sin(k * 9) * 0.6 * (1 - k), y = mix(logo.y + 9.1, 0, far) + Math.sin(k * Math.PI) * 1.4;
			const beat = 1 + 0.09 * Math.sin(t * 24);
			batch.put("heart", x, y, mix(0.9, 5.2, easeIn(k, 1.7)) * beat, 0.2 * Math.sin(k * 8) * (1 - k));
			for (let i = 1; i < 5; i++) {
				const old = k - i * 0.07;
				if (old > 0) batch.put(i % 2 ? "sparkle" : "heart", mix(-2.75, 0, smooth(old, 0, 1)) + Math.sin(old * 9 + i) * 0.9, mix(logo.y + 9.1, 0, smooth(old, 0, 1)) + Math.sin(old * Math.PI) * 1.4, 0.9 * bye * (1 - i * 0.12), i);
			}
		}
		// The last glint, when only the logo is left.
		if (t > C.gone && t < C.clear) batch.put("sparkle", 3.3, logo.y + 3.5, 4.6 * Math.sin(Math.PI * span(t, C.gone, C.clear)), (t - C.gone) * 3);
	}
}
