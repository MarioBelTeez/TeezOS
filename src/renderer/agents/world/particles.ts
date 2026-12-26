import type { Prop } from "./cast.ts";
import type { Parcel } from "./events.ts";
import { pointOn, type Curve, type Point } from "./paths.ts";

/**
 * Small pixels that fly about. Each one knows its whole life from the start,
 * so nothing is added up frame by frame: after a dropped frame, or a slow one,
 * it is where it should be.
 */

export type Particle = {
	readonly x: number;
	readonly y: number;
	/** Art pixels a second. */
	readonly vx: number;
	readonly vy: number;
	readonly gravity: number;
	/** Not there before this. */
	readonly from: number;
	readonly life: number;
	/** Its side in art pixels; it loses a pixel towards the end. */
	readonly size: number;
	readonly color: string;
	/** Drawn as this instead of a plain square. */
	readonly prop?: Prop;
	/** Follows a path, faster and faster, instead of its speed. */
	readonly path?: Curve;
};

/** More than this at once is a mess, not a celebration: what comes on top is left out. */
export const MAX_PARTICLES = 420;

/** How soon a pixel loses its speed to the air, per second. */
const DRAG = 3.2;

export const isOver = (particle: Particle, now: number): boolean => now >= particle.from + particle.life;

/** Where a particle is and how large; null before and after its time. */
export function particleAt(particle: Particle, now: number): (Point & { readonly size: number; readonly age: number }) | null {
	const ms = now - particle.from;
	if (ms < 0 || ms >= particle.life) return null;
	const age = ms / particle.life;
	const size = age > 0.6 ? Math.max(1, particle.size - 1) : particle.size;
	if (particle.path) return { ...pointOn(particle.path, age * age * (0.4 + 0.6 * age)), size, age };
	const t = ms / 1000;
	const glide = (1 - Math.exp(-DRAG * t)) / DRAG;
	return { x: particle.x + particle.vx * glide, y: particle.y + particle.vy * glide + (particle.gravity * t * t) / 2, size, age };
}

/** Each kind of news has its colours: light, middle, dark. */
export type Shades = readonly [light: string, middle: string, dark: string];
export const PARCEL_SHADES: Readonly<Record<Parcel, Shades>> = {
	instruction: ["#b5e2ff", "#4da6ff", "#2a62d8"],
	text: ["#ffeeb0", "#ffc94d", "#c98318"],
	picture: ["#ffe08a", "#7fd0ff", "#58b978"],
	failure: ["#ff9c94", "#ee3f52", "#8f2038"],
};
export const TOOL_SHADES: Shades = ["#d9c6ff", "#a27bff", "#6b42cf"];
export const SUCCESS_SHADES: Shades = ["#d2fbc4", "#73dc8c", "#2f9e5e"];

type Burst = { readonly count: number; readonly speed: number; readonly life: number; readonly shades: Shades; readonly gravity?: number; readonly lift?: number };

/** Pixels flying off in all directions, evenly enough to look round and unevenly enough to look alive. */
export function burst(at: Point, now: number, random: () => number, { count, speed, life, shades, gravity = 0, lift = 0 }: Burst): readonly Particle[] {
	return Array.from({ length: count }, (_, index) => {
		const angle = ((index + random() * 0.8) / count) * 2 * Math.PI;
		const pace = speed * (0.55 + random() * 0.6);
		return {
			x: at.x,
			y: at.y,
			vx: Math.cos(angle) * pace,
			vy: Math.sin(angle) * pace - lift,
			gravity,
			from: now,
			life: life * (0.6 + random() * 0.5),
			size: random() < 0.55 ? 2 : 1,
			color: shades[index % 3] ?? shades[0],
		};
	});
}

/** Pixels drawn in from around a point: something is gathering there. */
export function gather(at: Point, now: number, random: () => number, shades: Shades, count: number, radius: number): readonly Particle[] {
	return Array.from({ length: count }, (_, index) => {
		const angle = ((index + random()) / count) * 2 * Math.PI;
		const from = { x: at.x + Math.cos(angle) * radius, y: at.y + Math.sin(angle) * radius };
		const life = 200 + random() * 90;
		return { x: at.x, y: at.y, vx: 0, vy: 0, gravity: 0, from: now + random() * 60, life, size: 1, color: shades[index % 2] ?? shades[0], path: { from, bend: from, to: at } };
	});
}
