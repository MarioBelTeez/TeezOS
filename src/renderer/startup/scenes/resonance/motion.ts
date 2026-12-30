import { Euler, Vector3, type Matrix4, type PerspectiveCamera } from "three";
import { mix, settle, smooth } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";

export const FLOOR = -7;
export const FINAL_Z = 21.58 / (2 * Math.tan(Math.PI / 12));
export const WAVE_SPEED = 32;
const TUNE_HZ = 3.25;
const DAMPING = 0.67;
const ARC_DEPTH = 3.2;
const ROOM_WIDTH = 1.29;

export const finishAt = (t: number): number => smooth(t, 0, 0.09) * (1 - smooth(t, 4.3, C.clear));
export const stageAt = (t: number) => t <= C.power ? "blank" : t <= C.open ? "phosphor" : t < C.clear ? "world" : "artwork";

export function cameraAt(camera: PerspectiveCamera, t: number): void {
	const glide = smooth(t, -0.38, 2.84);
	const front = smooth(t, 2.86, C.settle), side = 1 - front;
	camera.position.set(
		mix(-5.6, 5.4, glide) * side,
		mix(3.4, 1.05, glide) * side,
		FINAL_Z + (mix(44, 32.8, glide) - FINAL_Z) * side,
	);
	camera.lookAt(-0.48 * side, -0.36 * side, 2.6 * side);
	const zoom = mix(Math.min(1, camera.aspect / ROOM_WIDTH), Math.min(1, camera.aspect / 0.54), front);
	if (camera.zoom !== zoom) {
		camera.zoom = zoom;
		camera.updateProjectionMatrix();
	}
}

// Artwork pivot, opening centre, pitch/yaw/roll, magnification,
// then the spaced-out arrangement between tuning and flight.
const path = [
	[-1.44, 0.35, -11.8, 1.16, -1.8, 0.32, -0.96, 0.38, 1.42, -7.25, 0.52, -1.2],
	[2.48, -1.59, 9.3, -0.35, 5.5, -0.42, 0.85, -0.54, 1.98, 7.45, -1.24, 0.65],
	[-0.07, -1.34, -2.9, 0.38, 6.4, -0.32, 0.95, -0.49, 1.62, -0.75, -0.76, 2.3],
	[2.71, 3.92, 4.7, 4.9, -5.2, -0.48, 0.34, -0.63, 2.8, 3.3, 5.8, -0.9],
	[1.91, 3.14, 0.86, 3.5, 14, 0.53, -0.58, 0.5, 1.27, 1.67, 4.48, 2.4],
	[2.71, 3.14, 6.4, 1.66, -0.8, 0.42, 0.62, -0.18, 2.1, 3.58, 4.18, 0.82],
	[3.51, 3.14, 10.7, 5.5, -8.2, -0.62, 0.48, 0.62, 3.5, 5.75, 4.56, -1.3],
	[2.71, 2.34, 3.55, -0.72, 10, -0.68, -0.62, 0.28, 1.77, 3.48, 2.59, 1.05],
	[3.5, 1.52, 6.48, -2.2, 15.8, 0.58, -0.76, -0.46, 1.9, 5.4, 1.66, 2.6],
	[4.15, 4.29, 13.4, 7.1, -13.2, 0.29, 0.73, -0.77, 1.72, 7.15, 6.24, -2.2],
] as const;

export const pivots = path.map(([x, y]) => new Vector3(x, y, -0.4));
export const groupOf = (i: number): number => i === 2 ? 0 : i < 2 ? i + 1 : 3;
const angle = new Euler();
const size = new Vector3();

// The wave stays put as its source moves.
const driftX = (i: number, t: number) => 0.42 * Math.sin(i * 2.1 + t * 0.78);
const driftZ = (i: number, t: number) => 0.38 * Math.cos(i + t * 0.93);
export const sources = [2, 0, 1, 5].map((i, group) => {
	const p = path[i]!, t = C.tones[group]!;
	return new Vector3(p[2] + driftX(i, t), FLOOR, p[4] + driftZ(i, t));
});

export function tremor(x: number, z: number, t: number): number {
	let displacement = 0;
	for (let j = 0; j < sources.length; j++) {
		const o = sources[j]!;
		const age = t - C.tones[j]! - Math.hypot(x - o.x, z - o.z) / WAVE_SPEED;
		if (age > 0) displacement += 0.042 * Math.sin(age * 58) * Math.exp(-age * 11) * smooth(age, 0, 0.028);
	}
	return displacement;
}

export function pieceAt(out: Matrix4, i: number, t: number): void {
	const pixel = Math.max(0, i - 3);
	const land = i < 2 ? 3.41 + 0.025 * i : i === 2 ? 3.48 : C.lock - (6 - pixel) * 0.024;
	if (t >= land) {
		out.identity();
		return;
	}
	const [px, py, x, y, z, rx, ry, rz, scale, tx, ty, tz] = path[i]!;
	const note = C.tones[groupOf(i)]!;
	const free = settle(t, note, TUNE_HZ, DAMPING);
	const travel = smooth(t, C.converge + (i < 2 ? 0 : i === 2 ? 0.036 : 0.05 + pixel * 0.021), land);
	const left = 1 - travel, arch = 4 * travel * left;
	const phase = t * 0.76 + i * 1.61;
	const sign = i % 2 ? -1 : 1;
	const sway = tremor(x, z, t) * left;
	const cx = mix(px, mix(tx, x + driftX(i, t), free), left) + sign * arch * (i < 2 ? 1.3 : 0.83) + sway;
	const cy = mix(py, mix(ty, y + 0.35 * Math.cos(phase), free), left) + arch * (i === 2 ? -0.82 : sign * 1.09) + sway;
	const cz = mix(-0.4, mix(tz, z + driftZ(i, t), free), left) + arch * (i < 2 ? -2.1 : ARC_DEPTH - 0.28 * pixel);
	const s = mix(1, mix(i < 3 ? 1.19 : 1.32, scale, free), left);
	angle.set(
		(rx + 0.19 * Math.sin(phase)) * free * left + 0.086 * sign * arch,
		mix(0.14, ry + 0.22 * Math.cos(phase), free) * left - sign * arch * 0.15,
		(rz + 0.15 * Math.sin(phase + i)) * free * left + sign * arch * 0.095,
	);
	out.makeRotationFromEuler(angle).scale(size.set(s, s, s));
	const e = out.elements;
	out.setPosition(cx - e[0] * px - e[4] * py + e[8] * 0.4,
		cy - e[1] * px - e[5] * py + e[9] * 0.4, cz - e[2] * px - e[6] * py + e[10] * 0.4);
}
