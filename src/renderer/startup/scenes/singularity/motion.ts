import type { PerspectiveCamera, Vector4 } from "three";
import { mix, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";

export const VIEW_HEIGHT = 21.58;
export const FINAL_Z = VIEW_HEIGHT / (2 * Math.tan(Math.PI / 12));
export const SHUTTER = 0.012;
const DEG = Math.PI / 180;
const DISC_TILT = 62 * DEG;
const DISC_ROLL = 7 * DEG;
const LOGO_YAW = 16 * DEG;
const LOGO_PITCH = 5 * DEG;
export const FALL = 2.39;
export const FALL_SPREAD = 0.14;
export const CORE_FROM = 2.67;
export const OUTER_RADIUS = 24;
export const FLIGHT_TIME = 0.049;
export const REVEAL_DELAY = 0.08;
export const FRONT_WIDTH = 0.026;
const PIXELS = [7, 8, 4, 5, 6, 3, 9];

export const finishAt = (t: number): number => smooth(t, 0, 0.3) * (1 - smooth(t, 3.9, C.clear));
export const particlesAt = (t: number): boolean => t > C.wake && t < C.clear;
export const surfaceAt = (t: number): boolean => t >= 3.4;
export const cameraZ = (t: number): number => 48 - 10 * smooth(t, -0.43, 2.67) + (FINAL_Z - 38) * smooth(t, C.burst, C.solid);

export function zoomAt(aspect: number, t: number): number {
	const room = smooth(t, C.pull, 1.67) * (1 - smooth(t, C.burst, 3.37));
	return mix(Math.min(1, aspect / 0.54), Math.min(1, aspect / 1.24), room);
}

export function cameraAt(camera: PerspectiveCamera, t: number): void {
	camera.position.set(0, 0, cameraZ(t));
	const zoom = zoomAt(camera.aspect, t);
	if (zoom !== camera.zoom) {
		camera.zoom = zoom;
		camera.updateProjectionMatrix();
	}
}

function angles(out: Vector4, x: number, z: number): Vector4 {
	return out.set(Math.cos(x), Math.sin(x), Math.cos(z), Math.sin(z));
}

export function logoTurn(out: Vector4, t: number): Vector4 {
	const weight = 1 - smooth(t, 3.27, C.solid);
	return angles(out, LOGO_PITCH * weight, LOGO_YAW * weight);
}

export function discTurn(out: Vector4, t: number): Vector4 {
	const weight = smooth(t, C.pull, 1.73);
	return angles(out, DISC_TILT * weight, DISC_ROLL * weight);
}

// Integral of a smoothstep velocity ramp. There is no pause at full speed.
function wind(t: number, start: number, end: number): number {
	const u = span(t, start, end);
	return (end - start) * u ** 3 * (1 - 0.5 * u) + Math.max(0, t - end);
}

// Binding, orbital time, contraction and radial flight, shared by both shutter samples.
export function flowAt(out: Vector4, t: number): Vector4 {
	const age = Math.max(0, t - C.burst);
	return out.set(
		smooth(t, C.pull, 1.61),
		wind(t, C.pull, C.vortex) + 1.7 * wind(t, C.collapse, 2.62),
		1 - 0.49 * smooth(t, C.collapse, 2.72),
		age / (age + FLIGHT_TIME),
	);
}

export function arrival(piece: number, x: number, y: number): number {
	if (piece < 2) return 3.355 + 0.004 * x - 0.004 * y;
	if (piece === 2) return 3.397 - 0.006 * y;
	return 3.432 + 0.0133 * PIXELS.indexOf(piece) + 0.001 * (x - y);
}

export const horizonAt = (t: number): number =>
	(1.22 + 0.39 * smooth(t, C.collapse, 2.44)) * smooth(t, 1.23, 1.83) * (1 - smooth(t, 2.46, 2.765));
export const waveAt = (t: number): number => 105 * Math.max(0, t - C.burst);
export const wavePower = (t: number): number => smooth(t, C.burst, 3.036) * (1 - smooth(t, 3.19, 3.32));
