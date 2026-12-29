import type { PerspectiveCamera, Vector3 } from "three";
import { mix, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";

export const VIEW_HEIGHT = 9.54 / 0.442;
export const CAMERA_Z = VIEW_HEIGHT / 2 / Math.tan(Math.PI / 12);
export const RADIUS = 3.2;
export const ORBITS = 6;
export const TRACE_END = C.release + 0.4;
const FLY_DISTANCE = 11.5;
const ROLL = 0.032;
const TURN = (14 * Math.PI) / 180;
const SPEED = 7.8;
const ANGLE = 1.27;
const HOLD = 0.12;

// Match each arc's position and winding at release to a stroke of the open frame.
const EDGES = [
	[3.5, 0.75, 3.5, -2.07],
	[-0.07, 4.19, 1.15, 3.48],
	[-1.21, -3.5, -3.64, -2.1],
	[-3.64, -2.1, -3.64, 2.1],
	[3.5, -2.07, 1.07, -3.5],
	[-3.64, 2.1, -0.07, 4.19],
] as const;

export function backgroundMix(t: number): number {
	return smooth(t, 0, C.lightsUp) * (1 - smooth(t, C.duskFrom, C.end));
}

export function cameraAt(camera: PerspectiveCamera, t: number): void {
	const drift = smooth(t, 0.76, 1.22) - smooth(t, 1.22, 1.89);
	const bank = smooth(t, 0.56, 0.98) - smooth(t, 0.98, 1.31);
	camera.position.set(0.39 * drift - 0.24 * bank, 0.09 * bank - 0.17 * drift, CAMERA_Z);
	camera.rotation.set(0, 0, ROLL * (bank - drift));
}

export function finishAt(t: number, out = { turn: 0, polish: 0, sheen: 0, shadow: 0 }) {
	out.turn = TURN * (1 - smooth(t, C.release + 0.06, 3.28));
	out.polish = 1 - smooth(t, C.duskFrom, C.end);
	out.sheen = smooth(t, C.sheenFrom, C.sheenFrom + 0.08) * (1 - smooth(t, C.sheenTo - 0.08, C.sheenTo));
	out.shadow = smooth(t, C.release, 2.97) * (1 - smooth(t, C.duskFrom, 3.94));
	return out;
}

export function compression(t: number): number {
	// Bias the close towards the end, leaving a short, nearly stationary hold.
	const k = span(t, C.compress, C.release);
	return smooth(k * k, 0, 1 - HOLD * 0.6);
}

export function opening(t: number): number {
	return smooth(t, C.release, C.release + 0.21);
}

// Integral of a smooth brake. Keeping the angle C2 gives a clean handoff to the straight strokes.
function orbitClock(t: number): number {
	const k = span(t, C.release - HOLD, C.release);
	return Math.min(t, C.release) - C.orbit - HOLD * k ** 4 * (2.5 - 3 * k + k * k);
}

const splitOf = (t: number, strand: number): number => (strand === 0 ? 0 : smooth(t, C.orbit, C.orbit + 0.36));
const planeOf = (t: number, strand: number): number => ((strand * Math.PI) / ORBITS) * splitOf(t, strand);
const tiltOf = (plane: number): number => 0.91 + 0.25 * Math.sin(plane * 3);

function orbit(out: Vector3, t: number, strand: number, lag: number): Vector3 {
	const split = splitOf(t, strand);
	const plane = planeOf(t, strand);
	const rate = SPEED + split * ((strand % 3) - 1) * 0.76;
	const angle = ANGLE + orbitClock(t) * rate + strand * 0.69 * split - lag;
	const radius = RADIUS * (1 - 0.6 * compression(t));
	const tilt = tiltOf(plane);
	const x = radius * Math.cos(angle);
	const y = radius * Math.sin(angle);
	const b = y * Math.cos(tilt);
	return out.set(x * Math.cos(plane) - b * Math.sin(plane), x * Math.sin(plane) + b * Math.cos(plane), y * Math.sin(tilt));
}

// Author the sweep in the plane through the origin, then undo perspective. Even at
// closest approach the head stays in shot. Every join uses a quintic with two flat derivatives.
function flight(out: Vector3, t: number): Vector3 {
	const x = 2.6 - 12.4 * smooth(t, C.launch, 0.95) + 18.6 * smooth(t, 0.82, 1.4);
	const y = 2.9 - 8.1 * smooth(t, 0.6, 1.12) + 10.4 * smooth(t, 0.98, 1.42) + 4.4 * smooth(t, 1.32, 1.52);
	const z = mix(-30, CAMERA_Z - FLY_DISTANCE, smooth(t, C.launch, C.flyby)) * (1 - smooth(t, C.flyby, 1.54));
	const scale = 1 - z / CAMERA_Z;
	const join = smooth(t, 1.31, C.orbit);
	if (join === 0) return out.set(x * scale, y * scale, z);
	orbit(out, t, 0, 0);
	return out.set(mix(x * scale, out.x, join), mix(y * scale, out.y, join), mix(z, out.z, join));
}

export function trailDelay(t: number): number {
	return mix(0.62, 0.51, smooth(t, C.orbit, 2.11));
}

export function trailAt(out: Vector3, t: number, strand: number, u: number): Vector3 {
	const lag = u * trailDelay(t);
	if (strand === 0 && t - lag < C.orbit) return flight(out, t - lag);
	const sweep = strand === 0 ? SPEED * lag : u * (4.9 + 0.3 * (strand % 3)) * smooth(t, C.orbit, 1.99);
	orbit(out, t, strand, sweep);
	if (t <= C.release) return out;
	const edge = EDGES[strand]!;
	const k = opening(t);
	return out.set(mix(out.x, mix(edge[0], edge[2], u), k), mix(out.y, mix(edge[1], edge[3], u), k), mix(out.z, 0.18, k));
}

export function headAt(out: Vector3, t: number): Vector3 {
	return trailAt(out, t, 0, 0);
}

/**
 * Which way the band is wide, before it is squared to its own direction; returns
 * its twist in radians. In flight both belong to the place, not the moment, so
 * the ribbon hangs in the air as it was drawn. In orbit it lies on the sphere.
 */
export function widthAt(out: Vector3, t: number, strand: number, u: number): number {
	const plane = planeOf(t, strand);
	const tilt = tiltOf(plane);
	out.set(-Math.sin(plane) * Math.sin(tilt), Math.cos(plane) * Math.sin(tilt), -Math.cos(tilt));
	const drawn = t - u * trailDelay(t);
	const flying = strand === 0 ? 1 - smooth(drawn, 1.15, C.orbit) : 0;
	if (flying > 0) {
		const roll = 0.45 - 0.7 * smooth(drawn, 0.6, 1.5);
		out.set(mix(out.x, Math.sin(roll), flying), mix(out.y, Math.cos(roll), flying), mix(out.z, 0.6, flying));
	}
	const k = opening(t);
	if (k > 0) {
		const [ax, ay, bx, by] = EDGES[strand]!;
		const length = Math.hypot(bx - ax, by - ay);
		// Whichever side is nearer to where the whole band already points, so it never turns over.
		const side = -(by - ay) * out.x + (bx - ax) * out.y < 0 ? -1 : 1;
		out.set(mix(out.x, (-(by - ay) / length) * side, k), mix(out.y, ((bx - ax) / length) * side, k), mix(out.z, 0, k));
	}
	return (0.5 * Math.sin(4.4 * drawn - 4.1) * flying + 0.22 * Math.sin(strand * 1.7 + u * 3)) * (1 - k);
}
