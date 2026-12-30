import type { PerspectiveCamera, Vector4 } from "three";
import { mix, pulse, settle, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";

const DEG = Math.PI / 180;
const TRAVEL = [38, -83, 128, -71];
const SPREAD = [0.42, 0.15, 0.11, 0.09];
const REGISTER = -13 * DEG;
const OVERSHOOT = 1.2 * DEG;
const PIXEL_ORDER = [7, 8, 4, 5, 6, 3, 9];
const WAVE_SPEED = 13 / 0.35;
const WAVE_RADII = [12, 10.2, 8.9, 7.35];
export const VIEW_HEIGHT = 9.54 / 0.442;
const CAMERA_Z = VIEW_HEIGHT / 2 / Math.tan(Math.PI / 12);

export function cameraAt(camera: PerspectiveCamera, t: number): void {
	const orbit = (1 - smooth(t, -0.6, C.hold)) * 0.78 + 0.22 * (1 - smooth(t, 2.86, C.hold));
	const yaw = 25 * DEG * orbit, pitch = -8 * DEG * orbit;
	const push = smooth(t, 2.91, C.hold) - smooth(t, C.ignite, 4.68);
	const distance = mix(25.8, CAMERA_Z, smooth(t, -0.16, 3.09)) - 2.25 * push;
	camera.position.set(distance * Math.sin(yaw) * Math.cos(pitch), distance * Math.sin(pitch), distance * Math.cos(yaw) * Math.cos(pitch));
	camera.lookAt(0, 0, 0);
}

export function finishAt(t: number): number {
	return smooth(t, 0, 0.3) * (1 - smooth(t, C.retract, C.clear));
}

export function machineAt(t: number): number {
	return smooth(t, C.spark, 0.3) * (1 - smooth(t, 4.43, C.clear));
}

export function pilotAt(t: number): number {
	const strike = pulse(t, C.spark, 0.012, 0.019) + 0.7 * pulse(t, C.spark + 0.073, 0.008, 0.016);
	return strike * (1 - smooth(t, C.spark + 0.1, C.spark + 0.12))
		+ smooth(t, C.light, 0.49) * (0.31 + 0.69 * smooth(t, C.light, C.hold)) * (1 - smooth(t, C.hold + 0.03, C.ignite + 0.01));
}

export function registerAt(t: number): number {
	return REGISTER * (1 - smooth(t, C.align, C.hold));
}

// Local to the common spindle. Both lobes have zero speed at contact.
export function ringAngle(i: number, t: number): number {
	const lock = C.locks[i]!;
	if (t >= lock + 0.12) return 0;
	const travel = TRAVEL[i]!;
	const bounce = smooth(t, lock, lock + 0.045) - smooth(t, lock + 0.045, lock + 0.12);
	return travel * DEG * (smooth(t, C.turn, lock) - 1) + Math.sign(travel) * OVERSHOOT * bounce;
}

// Absolute rotation, outward travel of each sector, axial travel and visibility.
export function ringAt(out: Vector4, i: number, t: number): Vector4 {
	const lock = C.locks[i]!;
	const release = C.retract + 0.115 + 0.085 * i;
	const retreat = smooth(t, release, release + 0.43);
	const hit = C.ignite + WAVE_RADII[i]! / WAVE_SPEED;
	const kick = smooth(t, hit - 0.035, hit + 0.02) - smooth(t, hit + 0.02, hit + 0.19);
	const seat = smooth(t, lock - 0.065, lock + 0.025);
	return out.set(
		registerAt(t) + ringAngle(i, t) - Math.sign(TRAVEL[i]!) * 7 * DEG * retreat,
		SPREAD[i]! * (1 - smooth(t, lock - 0.21, lock) + retreat),
		0.25 * (1 - seat) - 0.1 * kick - 14 * retreat,
		machineAt(t) * (1 - smooth(t, release, release + 0.39)),
	);
}

/** The wall goes first, being the farthest out; the bore dims once the logo stands in front of it. */
export const wallAt = (t: number): number => machineAt(t) * (1 - smooth(t, C.retract, 4.34));
export const boreAt = (t: number): number => machineAt(t) * (1 - 0.84 * smooth(t, C.ignite + 0.1, 3.8)) * (1 - smooth(t, C.retract, 4.5));

export function armAt(i: number, t: number): number {
	const at = C.calibrate + 0.35 + (i % 3) * 0.215;
	return smooth(t, at - 0.27, at) - smooth(t, C.retract + 0.05, C.retract + 0.32);
}

// Offset in machine space and reveal. Pixels advance out of the well in 30 ms steps.
export function pieceAt(out: Vector4, i: number, t: number): Vector4 {
	const pixel = i >= 3;
	const start = C.ignite + (pixel ? 0.043 + 0.03 * PIXEL_ORDER.indexOf(i) : i * 0.009);
	const duration = pixel ? 0.115 : 0.235;
	if (t >= start + duration) return out.set(0, 0, 0, 1);
	const left = settle(t, start, pixel ? 7.7 : 4.1, 0.79) * (1 - smooth(t, start + duration * 0.65, start + duration));
	const side = i === 0 ? -1 : i === 1 ? 1 : 0;
	return out.set(side * 2.52 * left, 0, -(pixel ? 2.5 : i === 2 ? 7 : 1.25) * left, smooth(t, start, start + (pixel ? 0.045 : 0.04)));
}

export function waveAt(t: number): number {
	return WAVE_SPEED * (t - C.ignite);
}

// Integral of a rising rate. Stop the travelling packets for the hold.
export function packetAt(t: number): number {
	const x = span(t, C.charge, C.hold);
	return 1.7 * (Math.min(t, C.hold) - C.calibrate) + 2.2 * x * x;
}
