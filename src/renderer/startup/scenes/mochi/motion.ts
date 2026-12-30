import { clamp01, easeIn, easeOut, mix, pulse, settle, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import type { PoseId } from "./poses.ts";
import type { Stance } from "./puppet.ts";

/**
 * What Mochi does, and what happens to the logo meanwhile. Units: the screen
 * is 21.58 tall, its middle is the origin, y is up; angles in radians.
 */

export const VIEW_HEIGHT = 21.58;
export const FLOOR = -VIEW_HEIGHT / 2;

const TAU = Math.PI * 2;

/** 0 before, then a spring's way to 1, over it and back. */
export const spring = (t: number, at: number, frequency: number, damping: number): number => 1 - settle(t, at, frequency, damping);

/** Shaking that starts at `at` and dies away. */
export const wobble = (t: number, at: number, frequency: number, decay: number): number => (t <= at ? 0 : Math.exp(-(t - at) / decay) * Math.sin((t - at) * frequency * TAU));

/** Which drawing is on screen, and since when. */
const POSES_AT: readonly (readonly [PoseId, number, number])[] = [
	["peek", C.ears, 0], ["jump", C.jump, 1], ["wave", C.land, 1], ["wink", C.wink, 0.8], ["present", C.present, 1], ["shock", C.shock, 1.5], ["dive", C.dive, 1],
	["phew", C.catch, 1.3], ["focus", C.magic, 0.8], ["push", C.push, 1.2], ["lean", C.lean, 1], ["heart", C.heart, 0.6],
];

/** Small windows make everything but the last picture smaller, so nobody is cut off at the sides. */
export const roomFor = (aspect: number): number => Math.min(1, aspect / 1.2);
export const zoomFor = (aspect: number): number => Math.min(1, aspect / 0.54);

/** The clock of the things floating about: it stops while Mochi is shocked. */
export const worldTime = (t: number): number => t - Math.max(0, Math.min(t, C.dive) - C.shock) * 0.94;

export type LogoState = { visible: boolean; x: number; y: number; scale: number; squash: number; turn: number; roll: number; nod: number; candy: number; shine: number; sweep: number; backing: number };
export const newLogo = (): LogoState => ({ visible: false, x: 0, y: 0, scale: 1, squash: 1, turn: 0, roll: 0, nod: 0, candy: 1, shine: 0, sweep: 0, backing: 0 });

/** How far below the middle the logo is while Mochi rests on it. */
const REST = -3.35;
/** The logo's top edge above its middle. */
const TOP = 4.3;

/** Where the logo floats in its window; the window hangs there too. */
export const WINDOW = { x: -5.6, y: 4.3 } as const;
/** How high her hands push it at you. */
const HANDS = -4.6;
/** Where she catches it. */
const CAUGHT = { x: -3.4, y: -1.5, scale: 0.72 } as const;

export function logoAt(out: LogoState, t: number, aspect: number): LogoState {
	const room = roomFor(aspect);
	out.visible = (t >= C.present && t < C.burst - 0.06) || t >= C.burst;
	out.turn = out.roll = out.nod = out.shine = out.sweep = out.backing = 0;
	out.squash = out.candy = 1;
	if (t < C.burst) {
		const slide = easeIn(span(t, C.slip, C.shock), 2), w = worldTime(t);
		const stuck = span(t, C.shock, C.dive);
		const fall = easeIn(span(t, C.dive, C.catch), 1.9);
		const caught = smooth(t, C.magic - 0.04, C.magic + 0.26);
		const dip = pulse(t, C.catch, 0.04, 0.09);
		out.x = mix(mix(WINDOW.x - slide * 0.35, CAUGHT.x, fall), 0, caught);
		out.y = mix(mix(WINDOW.y - 0.35 + 0.14 * Math.sin(w * 7) * (1 - slide) - slide * 1.7 - stuck * 0.25, CAUGHT.y, fall) - dip * 1.1, -0.9 + 0.22 * Math.sin((t - C.magic) * 8), caught);
		out.scale = mix(mix(0.42 * spring(t, C.present + 0.05, 3.6, 0.4), CAUGHT.scale, fall), 0.5, caught);
		out.roll = mix(-slide * 0.42 - stuck * 0.06, -TAU, fall) + (fall >= 1 ? TAU : 0) + wobble(t, C.catch, 4.2, 0.13) * 0.16;
		out.turn = 0.5 * Math.sin(fall * Math.PI) + caught * 0.3 * Math.sin((t - C.magic) * 5);
		out.squash = 1 - 0.2 * dip;
		out.shine = 0.5 * caught;
		out.sweep = mix(-7, 7, span(t, C.open - 0.05, C.push));
		// Wind up, then straight at you.
		const back = smooth(t, C.push - 0.1, C.push + 0.02), out2 = easeIn(span(t, C.push + 0.02, C.burst - 0.06), 2);
		out.scale = out.scale * (1 - 0.18 * back) + out2 * 2.1;
		out.y = mix(out.y, HANDS, smooth(t, C.push, C.push + 0.06));
		out.backing = smooth(t, C.dive, C.dive + 0.08);
		out.x *= room;
		out.y = FLOOR + (out.y - FLOOR) * room;
		out.scale *= room;
		return out;
	}
	const done = smooth(t, C.ears2 + 0.02, C.clear - 0.02);
	const alive = 1 - done;
	const land = settle(t, C.burst, 2.9, 0.3), leaned = pulse(t, C.lean + 0.12, 0.05, 0.12);
	const rise = settle(t, C.duck, 2.1, 0.36);
	out.x = 0;
	out.y = alive * (REST * rise - 0.55 * leaned + 0.9 * land);
	out.scale = 1 - 0.86 * land * alive;
	out.squash = 1 + alive * (0.2 * wobble(t, C.burst + 0.05, 3.4, 0.16) - 0.09 * leaned + 0.1 * wobble(t, C.duck, 3.2, 0.12));
	out.roll = alive * (0.28 * land + 0.035 * wobble(t, C.lean + 0.1, 2.6, 0.2) + 0.03 * wobble(t, C.heart, 2.4, 0.2));
	out.turn = alive * 0.9 * land;
	out.nod = alive * 0.1 * Math.sin((t - C.burst) * 3) * (1 - land);
	out.candy = 1 - smooth(t, C.wipe, C.clear - 0.04);
	out.backing = t < C.clear ? 1 : 0;
	out.shine = 0.75 * Math.sin(Math.PI * span(t, 5.62, 6)) + 0.9 * Math.sin(Math.PI * span(t, C.gone - 0.06, C.clear - 0.02));
	out.sweep = t < 6.3 ? mix(-7, 7, span(t, 5.62, 6)) : mix(-7, 7, span(t, C.gone - 0.06, C.clear - 0.02));
	return out;
}

const place = (out: Stance, x: number, y: number, height: number): void => {
	out.x = x;
	out.y = y;
	out.height = height;
};

/** Mochi at `t`. `logo` is the logo at the same moment: she rests on it. */
export function stanceAt(out: Stance, t: number, aspect: number, logo: LogoState): Stance {
	// The reveal is the logo's alone.
	out.visible = t >= C.ears && t < C.gone + 0.14 && (t < C.burst - 0.06 || t >= C.lean);
	if (!out.visible) return out;
	let i = POSES_AT.length - 1;
	while (i > 0 && t < POSES_AT[i]![1]) i--;
	const [pose, since, power] = POSES_AT[i]!;
	out.pose = pose;
	out.angle = out.sway = out.face = 0;
	out.shadow = 1;
	out.front = false;
	out.look.set(0, 0);

	// Whatever hangs on her is late, and swings out. Then it never quite rests.
	const m = out.muscles, now = worldTime(t);
	const ears = settle(t, since, 3.6, 0.2) * power, curl = settle(t, since, 2.7, 0.14) * power, tails = settle(t, since, 2.3, 0.17) * power;
	const twitch = (at: number): number => wobble(t, at, 11, 0.06);
	m.earLeft = -0.3 * ears + 0.02 * Math.sin(now * 4.1);
	m.earRight = 0.3 * ears + 0.02 * Math.sin(now * 3.7 + 1);
	m.curl = 0.42 * curl + 0.07 * Math.sin(now * 5.2);
	m.tailLeft = 0.42 * tails + 0.05 * Math.sin(now * 3.9 + 2);
	m.tailRight = -0.42 * tails + 0.05 * Math.sin(now * 4.3);
	m.armLeft = m.armRight = m.head = m.restLeft = m.restRight = 0;
	out.stretch = 1 + 0.008 * Math.sin(now * 6.5);
	const land = settle(t, since, 4, 0.26);

	switch (pose) {
		case "peek": {
			const h = 14.6;
			// Only the ears, then the eyes, then all of her.
			const show = 0.27 * spring(t, C.ears, 3.4, 0.34) + 0.37 * spring(t, C.eyes, 3, 0.4) + 0.37 * spring(t, C.notice, 3.8, 0.34);
			const crouch = smooth(t, C.jump - 0.13, C.jump - 0.03);
			// Never higher than the edge she holds on to.
			place(out, 0, FLOOR - h * Math.max(0.036, 1 - show) - crouch * 4.2, h);
			out.stretch += 0.14 * wobble(t, C.notice, 4.2, 0.12) - 0.12 * crouch + 0.05 * wobble(t, C.ears, 4, 0.1);
			const turn = -spring(t, C.lookLeft, 4, 0.7) + 2 * spring(t, C.lookRight, 4, 0.7) - spring(t, C.notice - 0.05, 5, 0.8);
			out.look.set(turn * 0.013, 0.004 * Math.sin(now * 3) + 0.006 * (1 - spring(t, C.notice, 4, 0.8)));
			out.angle = -0.055 * turn;
			m.head = 0.05 * turn;
			m.earLeft += 0.3 * twitch(C.ears + 0.12) + 0.22 * twitch(C.lookLeft) - 0.24 * wobble(t, C.notice, 5, 0.12);
			m.earRight += -0.3 * twitch(C.ears + 0.19) - 0.22 * twitch(C.lookRight) + 0.24 * wobble(t, C.notice, 5, 0.12);
			m.curl += 0.5 * wobble(t, C.notice, 3.4, 0.2) + 0.18 * turn;
			const shut = (t > C.blink1 && t < C.blink1 + 0.07) || (t > C.blink2 && t < C.blink2 + 0.07);
			out.face = shut ? 1 : t > C.notice ? 2 : 0;
			out.shadow = 0;
			break;
		}
		case "jump": {
			const k = span(t, C.jump, C.land), up = easeOut(k * 1.55, 2.6);
			place(out, 0, mix(-31, FLOOR + 0.7 + 1.5 * Math.sin(Math.PI * clamp01(k * 1.2)), up), 20.6);
			out.stretch += 0.34 * (1 - up) - 0.05 * Math.sin(k * Math.PI);
			out.angle = 0.1 * (1 - up) - 0.03;
			m.armLeft = -0.5 * (1 - up) + 0.1 * Math.sin(k * 9);
			m.armRight = 0.5 * (1 - up) - 0.1 * Math.sin(k * 9);
			break;
		}
		case "wave": {
			place(out, 1.6, FLOOR - 1.6, 22);
			out.stretch -= 0.15 * land;
			m.armRight = 0.2 * Math.sin((t - C.hello) * TAU * 3.3) * smooth(t, C.land, C.hello + 0.1);
			m.head = 0.05 * Math.sin((t - C.hello) * TAU * 1.65);
			out.sway = -0.3 * Math.sin((t - C.hello) * TAU * 1.65);
			m.tailLeft += 0.12 * Math.sin((t - C.hello) * TAU * 1.65 + 1);
			break;
		}
		case "wink": {
			place(out, 1.2, FLOOR - 9.2 - 0.4 * land, 30.5 * (1 - 0.13 * land) + (t - since) * 2.2);
			out.angle = 0.045 - 0.05 * land;
			m.armLeft = 0.2 * land;
			m.head = 0.06 * spring(t, since, 3, 0.35);
			m.earRight += 0.3 * twitch(since + 0.1);
			break;
		}
		case "present": {
			const slip = smooth(t, C.slip, C.slip + 0.1);
			place(out, 5.6, FLOOR + 0.35, 19.4);
			out.stretch -= 0.13 * land + 0.03 * slip;
			out.sway = -0.5 * spring(t, since, 2.6, 0.4);
			m.armLeft = 0.12 * land + 0.05 * Math.sin((t - since) * 9) - 0.14 * slip;
			m.head = -0.05 + 0.1 * slip;
			break;
		}
		case "shock": {
			// A jolt, then nothing but trembling.
			const jolt = settle(t, since, 7, 0.24);
			place(out, 5.9 + 0.09 * Math.sin(t * 190), FLOOR - 0.5, 19.8 * (1 + 0.02 * span(t, since, C.dive)));
			out.stretch = 1 + 0.2 * jolt;
			m.armLeft = -0.25 * jolt;
			m.armRight = 0.25 * jolt;
			break;
		}
		case "dive": {
			const k = span(t, since, C.catch), go = easeOut(k, 1.7);
			place(out, mix(13.5, 1.5, go), mix(-6.4, -10.6, k) + 3.6 * Math.sin(Math.PI * k), 10.4);
			out.angle = mix(-0.22, 0.12, k);
			// Drawn out by the speed.
			out.stretch = 1 - 0.2 * (1 - k);
			m.armLeft = 0.16 * Math.sin(k * 21);
			m.armRight = 0.22 * Math.sin(k * 24 + 1);
			m.tailRight = 0.3 * Math.sin(k * 15);
			break;
		}
		case "phew": {
			const relief = smooth(t, C.sigh, C.sigh + 0.12);
			place(out, CAUGHT.x, FLOOR + 0.15, 8.9);
			out.stretch = 1 - 0.3 * settle(t, since, 4.4, 0.24) - 0.05 * relief;
			m.armLeft = 0.17 + 0.07 * land;
			m.armRight = -0.17 - 0.07 * land;
			m.earLeft -= 0.16 * relief;
			m.earRight += 0.16 * relief;
			break;
		}
		case "focus": {
			const open = t >= C.open, full = smooth(t, C.magic + 0.05, C.open);
			place(out, 0, FLOOR - 2.7 + 0.35 * Math.sin((t - since) * 5) * full, 23.4);
			out.stretch += -0.1 * land + 0.05 * wobble(t, C.open, 4, 0.1) - 0.06 * smooth(t, C.push - 0.11, C.push);
			out.face = open ? 1 : 0;
			// The magic lifts her hair and her ears.
			const float = full * (1 + 0.25 * Math.sin(t * 13));
			m.tailLeft += 0.5 * float;
			m.tailRight -= 0.5 * float;
			m.earLeft += 0.14 * full - 0.3 * wobble(t, C.open, 5, 0.12);
			m.earRight += -0.14 * full + 0.3 * wobble(t, C.open, 5, 0.12);
			m.curl += 0.2 * Math.sin(t * 17) * full;
			m.armLeft = 0.06 * Math.sin(t * 11);
			m.armRight = -0.06 * Math.sin(t * 11);
			break;
		}
		case "push": {
			const go = easeOut(span(t, since, C.fill), 2);
			place(out, 0, FLOOR - 1.6 - 1.2 * go, mix(15, 19.5, go));
			out.stretch = 1 + 0.12 * land;
			m.armLeft = -0.3 * (1 - go);
			m.armRight = 0.3 * (1 - go);
			break;
		}
		case "lean":
		case "heart": {
			const h = 9.3, top = logo.y + TOP * logo.scale * logo.squash;
			const up = spring(t, C.lean, 3.3, 0.36), hide = smooth(t, C.duck, C.duck + 0.09), away = easeIn(span(t, C.gone, C.gone + 0.12), 2);
			const small = mix(1, 0.6, hide);
			const peep = hide * (h * small * 0.79 + 0.35 * Math.sin(Math.PI * span(t, C.ears2, C.gone)) * -1) + away * 5;
			place(out, 0.15, top - 0.75 - h * 0.95 * (1 - up) - peep, h * small);
			out.front = t > C.lean + 0.1 && t < C.duck;
			out.stretch += 0.12 * wobble(t, C.lean + 0.1, 3.8, 0.14) + 0.06 * wobble(t, C.heart, 4, 0.12) - 0.14 * Math.sin(Math.PI * span(t, C.duck - 0.08, C.duck + 0.05));
			m.head = 0.05 * Math.sin((t - C.lean) * 4) - (pose === "heart" ? 0.05 * spring(t, C.heart, 3, 0.35) : 0);
			m.restLeft = -0.4 - 0.06 * wobble(t, C.lean + 0.1, 3.4, 0.14);
			m.restRight = 0.42 + 0.06 * wobble(t, C.lean + 0.1, 3.4, 0.14);
			out.look.set(0.004 * Math.sin((t - C.lean) * 5), -0.004);
			m.earLeft += 0.26 * twitch(5.86) + 0.34 * twitch(C.ears2);
			m.earRight -= 0.26 * twitch(5.94) + 0.34 * twitch(C.ears2 + 0.05);
			if (pose === "heart") m.armLeft = -0.25 * land + 0.04 * Math.sin((t - C.heart) * 16);
			break;
		}
	}
	if (t < C.burst) {
		const room = roomFor(aspect);
		out.x *= room;
		out.y = FLOOR + (out.y - FLOOR) * room;
		out.height *= room;
	}
	return out;
}

/** The camera: shift x and y, zoom. Quiet at both ends. */
export function cameraAt(t: number, aspect: number): readonly [number, number, number] {
	const hit = (at: number, power: number): number => power * pulse(t, at, 0.02, 0.07);
	const alive = t < C.duck ? 1 : 0;
	const shake = alive * (hit(C.land, 0.24) + hit(C.shock, 0.5) + hit(C.catch, 0.4) + hit(C.burst, 0.42));
	view[0] = shake * Math.sin(t * 83);
	view[1] = shake * Math.sin(t * 97 + 1);
	view[2] = zoomFor(aspect) * (1 + alive * (hit(C.land, 0.03) + hit(C.shock, 0.07) + hit(C.catch, 0.05) + hit(C.burst, 0.06) + 0.02 * smooth(t, C.shock, C.dive - 0.02) * (t < C.dive ? 1 : 0)));
	return view;
}
const view: [number, number, number] = [0, 0, 1];

/** The candy heart over the whole screen: its middle, its size, and the size of the heart-shaped hole in it, through which the app shows. */
export function heartAt(out: { set(x: number, y: number, z: number, w: number): unknown }, t: number, aspect: number): boolean {
	const all = VIEW_HEIGHT * (2.1 + aspect * 1.6) / zoomFor(aspect);
	if (t >= C.fill - 0.05 && t < C.burst) {
		out.set(0, HANDS * (1 - span(t, C.fill, C.burst - 0.08)), 0.5 + all * easeIn(span(t, C.fill - 0.05, C.burst - 0.06), 2.2), 0);
		return true;
	}
	if (t < C.wipe) return false;
	out.set(0, 0, 3.1 + all * easeIn(span(t, C.wipe, C.clear - 0.05), 2.1), all * easeIn(span(t, C.wipe + 0.05, C.clear - 0.01), 2));
	return true;
}
