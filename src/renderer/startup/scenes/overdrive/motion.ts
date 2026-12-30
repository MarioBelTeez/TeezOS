import type { PerspectiveCamera, Vector3 } from "three";
import { mix, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";

export const VIEW_HEIGHT = 21.58;
export const FINAL_Z = VIEW_HEIGHT / (2 * Math.tan(Math.PI / 12));
export const EYE = 0.86;
const DROP = 0.17, RECOVER = 0.25;
const BEND = 1.18;
const LEAN = 0.27;
const PULLBACK = 0.62;
const PUSH = 1.34;
const CLOSE_HEIGHT = 6.2, LEAD = 1.5, LAG = 0.052;
export const DRIFT = 28 * Math.PI / 180;
export const BAR_Y = 1.205, TURN_X = 2.31, TURN_R = 2.39, TURN_Y = BAR_Y + TURN_R;
export const BAR_END = 4.76, STEM_START = BAR_END + 1.5 * Math.PI * TURN_R;
export const STEM_END = STEM_START + TURN_Y + 4.62;

export function shotAt(t: number) {
	if (t < C.ignition) return "blank";
	if (t < C.macros[0]) return "ignition";
	if (t < C.macros[1]) return "carbon";
	if (t < C.macros[2]) return "turbine";
	if (t < C.macros[3]) return "gears";
	if (t < C.grid) return "exhaust";
	if (t < C.launch) return "grid";
	if (t < C.track) return "run";
	if (t < C.impact) return "track";
	return t < C.clear ? "metal" : "art";
}

export const finishAt = (t: number) => smooth(t, 0, 0.09) * (1 - smooth(t, C.click, C.clear));
export const gearAt = (t: number, g: number) => smooth(t, g + 0.04, g + DROP + RECOVER);
export const liftAt = (t: number, g: number) => smooth(t, g, g + DROP) - smooth(t, g + DROP, g + DROP + RECOVER);
export const surge = (t: number, g: number) => smooth(t, g + DROP, g + 0.36) - smooth(t, g + 0.36, g + 0.65);

// Integral of the quintic ramp, continued at unit slope.
function integral(t: number, start: number, end: number): number {
	const u = span(t, start, end);
	return (end - start) * u ** 4 * (2.5 - 3 * u + u * u) + Math.max(t - end, 0);
}

function drive(t: number, ramp: typeof smooth): number {
	let v = 58 * ramp(t, C.launch, C.launch + 0.38) + 39 * ramp(t, C.launch + 0.2, C.track);
	for (let i = 0; i < C.gears.length; i++) {
		const g = C.gears[i]!, loss = 18 + 6 * i;
		v += (loss + 28) * ramp(t, g + DROP, g + DROP + RECOVER) - loss * ramp(t, g, g + DROP);
	}
	return v;
}

export const speedAt = (t: number) => drive(t, smooth);
export const distanceAt = (t: number) => drive(t, integral);
export const travel = (t: number) => distanceAt(t) - PULLBACK * smooth(t, C.lights[4], C.launch);

const ENTRY = travel(C.launch + 1.08), EXIT = travel(C.launch + 1.93);
const RADIUS = (EXIT - ENTRY) / BEND;
export const heading = (s: number) => BEND * span(s, ENTRY, EXIT);
export const roadX = (s: number) => RADIUS * (1 - Math.cos(heading(s))) + Math.max(0, s - EXIT) * Math.sin(BEND);
export const roadZ = (s: number) => -Math.min(s, ENTRY) - RADIUS * Math.sin(heading(s)) - Math.max(0, s - EXIT) * Math.cos(BEND);
export const bank = (s: number) => LEAN * (smooth(s, ENTRY - 12, ENTRY + 28) - smooth(s, EXIT - 28, EXIT + 12));

// Rear axle. The three Bernstein coefficients of velocity on each span
// are v0, 3 * mean - v0 - v1, v1. All three stay strictly positive.
export const splits = [
	[C.barFrom, 0, 21],
	[C.barTo, BAR_END, 21.5],
	[(C.barTo + C.stemFrom) / 2, mix(BAR_END, STEM_START, 0.53), 13.5],
	[C.stemFrom, STEM_START, 17.8],
	[C.stemTo, STEM_END, 29],
] as const;

export function trackDistance(t: number): number {
	if (t <= C.barFrom) return (t - C.barFrom) * splits[0][2];
	for (let i = 1; i < splits.length; i++) {
		const [end, b, v1] = splits[i]!;
		if (t > end) continue;
		const [start, a, v0] = splits[i - 1]!;
		const dt = end - start, u = (t - start) / dt;
		return mix(a, b, u * u * (3 - 2 * u)) + dt * u * (1 - u) * (v0 * (1 - u) - v1 * u);
	}
	return STEM_END + (t - C.stemTo) * splits[4][2];
}

export const trackHeading = (s: number) => 1.5 * Math.PI * span(s, BAR_END, STEM_START);
export const trackX = (s: number) => TURN_X + Math.min(0, s - BAR_END) + TURN_R * Math.sin(trackHeading(s));
export const trackY = (s: number) => TURN_Y - TURN_R * Math.cos(trackHeading(s)) - Math.max(0, s - STEM_START);
export const driftAt = (s: number) => DRIFT * Math.sin(trackHeading(s) / 1.5) ** 2;

export function trackCamera(p: Vector3, t: number): void {
	const settle = C.barTo + 0.22;
	const pull = smooth(t, C.barFrom + 0.08, C.silence);
	const turn = smooth(t, C.barFrom + 0.04, settle);
	const hold = 1 - smooth(t, settle, C.stemTo + 0.06);
	const follow = trackX(trackDistance(t - LAG)) + LEAD;
	p.set(hold * mix(follow, 2.1, turn), hold * mix(BAR_Y, 3.1, turn),
		FINAL_Z * mix(CLOSE_HEIGHT / VIEW_HEIGHT, 1, pull));
}

export function cameraAt(camera: PerspectiveCamera, t: number): void {
	const aspect = camera.aspect;
	camera.zoom = Math.min(1, aspect / 0.54);
	camera.fov = 30;
	camera.rotation.set(0, 0, 0, "YXZ");
	if (t < C.grid) {
		const m = C.macros;
		const u = t < m[0] ? span(t, C.ignition, m[0]) : t < m[1] ? span(t, m[0], m[1])
			: t < m[2] ? span(t, m[1], m[2]) : t < m[3] ? span(t, m[2], m[3]) : span(t, m[3], C.grid);
		camera.zoom = Math.min(1, aspect / 0.93);
		const z = t < m[0] ? 9 : t < m[1] ? 5.2 : t < m[2] ? 8.6 : t < m[3] ? 7.4 : 9.1;
		camera.position.set((u - 0.5) * 0.48, 0.13 - 0.19 * u, z - 0.38 * u);
	} else if (t < C.track) {
		const s = travel(t), turn = bank(s), go = smooth(t, C.launch, C.launch + 0.48);
		const lift = liftAt(t, C.gears[0]) + liftAt(t, C.gears[1]);
		const swell = surge(t, C.gears[0]) + surge(t, C.gears[1]);
		camera.fov = 38 + 28 * go + 5 * smooth(t, C.launch + 0.6, C.launch + 2.3) - 3.8 * lift + 3 * swell;
		camera.zoom = mix(Math.min(1, aspect / 1.32), Math.min(1, aspect / 0.83), go);
		camera.position.set(roadX(s), EYE + 0.0022 * Math.sin(249 * t) + 0.0015 * Math.sin(363 * t), roadZ(s));
		// Look into the bend. Leave some roll relative to the banked track.
		const aim = s + 8 * go;
		const yaw = (integralHeading(aim + 8) - integralHeading(aim - 8)) / 16;
		camera.rotation.set(0.154 - 0.128 * go, -yaw, -turn * 1.68 + 0.00045 * Math.sin(281 * t), "YXZ");
	} else if (t < C.impact) {
		trackCamera(camera.position, t);
		// A narrow window sees the close part from higher up, so the car never leaves it.
		camera.zoom = mix(Math.min(1, aspect / 1.34), camera.zoom, smooth(t, C.barTo, C.silence));
	} else {
		const z = FINAL_Z + PUSH * (1 - smooth(t, C.impact, C.click));
		camera.position.set(0, 0, z);
	}
	camera.updateProjectionMatrix();
}

// Averaging the tangent across the entry and exit avoids a step in yaw rate.
function integralHeading(s: number): number {
	return 0.5 * RADIUS * heading(s) ** 2 + BEND * Math.max(0, s - EXIT);
}
