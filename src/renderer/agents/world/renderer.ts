import type { Clip, Frame, Pose, Prop } from "./cast.ts";
import { stateOf } from "./character.ts";
import { hashOf } from "./motion.ts";
import { PARCEL_SHADES, particleAt } from "./particles.ts";
import { curveBetween, lengthOfCurve, pointOn, type Curve } from "./paths.ts";
import { poolOfLight, rgbOf, type Paint } from "./pixels.ts";
import { Show, WAVE_MS, WAVE_REACH, propOf, type Actor } from "./show.ts";
import type { Sprites } from "./sprites.ts";

/**
 * Draws a stage. A canvas has one pixel for each art pixel and the page
 * enlarges it by a whole number of screen pixels, so everything here (sprites,
 * parcels, light) sits on the same grid and can't blur, and a frame costs
 * little however large the panel is.
 *
 * There are two of them, one behind the names and one in front: a parcel that
 * crosses a name must not vanish behind it.
 */

/** Room above the stage for what floats over a head. */
export const BLEED = 16;
const PATH_DOT_GAP = 6;
const POOL = { rx: 150, ry: 84 };
const MOTES = 22;
const WAVE_BLOCK = 3;
/** Seen a little from above, a ring is wider than high. */
const WAVE_TILT = 0.8;
/** Those that hover; the others stand and breathe. */
const HOVERS: ReadonlySet<string> = new Set(["orchestrator", "astra", "prism"]);

export type Scene = {
	readonly show: Show;
	readonly sprites: Sprites;
	readonly paint: Paint;
	readonly width: number;
	readonly height: number;
	/** Whose log is open. */
	readonly selected: string | null;
	readonly now: number;
};

type Context = CanvasRenderingContext2D;

/** Since when each character has its present pose, so a clip starts at its first frame. */
const posedSince = new WeakMap<Actor, { pose: Pose; at: number }>();

function frameOf(clip: Clip, ms: number): Frame | undefined {
	const index = Math.floor((Math.max(0, ms) / 1000) * clip.fps);
	return clip.frames[clip.loop ? index % clip.frames.length : Math.min(index, clip.frames.length - 1)];
}

function drawProp(context: Context, { sprites, now, show }: Scene, prop: Prop, x: number, y: number, since: number): void {
	const frame = frameOf(sprites.atlas.props[prop], show.reduced ? 0 : now - since);
	if (frame && sprites.image) context.drawImage(sprites.image, frame.x, frame.y, frame.w, frame.h, Math.round(x - frame.w / 2), Math.round(y - frame.h / 2), frame.w, frame.h);
}

function drawLight(context: Context, color: readonly [number, number, number], x: number, y: number, rx: number, ry: number, strength: number): void {
	if (strength <= 0.01) return;
	context.globalAlpha = Math.min(1, strength);
	context.drawImage(poolOfLight(color, rx, ry), Math.round(x) - rx, Math.round(y) - ry);
	context.globalAlpha = 1;
}

function clear(context: Context, { width, height }: Scene): void {
	context.setTransform(1, 0, 0, 1, 0, 0);
	context.clearRect(0, 0, width, height + BLEED);
	context.imageSmoothingEnabled = false;
	context.translate(0, BLEED);
}

/** The light, the paths and the characters. */
export function drawBehind(context: Context, scene: Scene): void {
	const { show, paint, now } = scene;
	clear(context, scene);
	const actors = [...show.actors.values()];

	const lead = actors.find((actor) => actor.leads);
	if (lead) {
		const at = show.placeOf(lead, now);
		const breath = show.reduced ? 0 : Math.sin(now / 1900) * 0.02;
		drawLight(context, paint.accent, at.x, at.y - 14, POOL.rx, POOL.ry, (paint.isLight ? 0.2 : 0.24) + breath + lead.glow * 0.12);
	}
	drawMotes(context, scene);
	for (const actor of actors) drawRestingPath(context, scene, actor);
	drawPaths(context, scene);
	drawWaves(context, scene, lead);
	for (const actor of actors) drawGround(context, scene, actor);
	actors.sort((a, b) => a.home.y - b.home.y || a.home.x - b.home.x);
	for (const actor of actors) drawActor(context, scene, actor);
}

/** What flies between the characters and floats over their heads. */
export function drawInFront(context: Context, scene: Scene): void {
	const { show, now } = scene;
	clear(context, scene);
	drawParticles(context, scene);
	drawPackets(context, scene);
	for (const actor of show.actors.values()) drawOverhead(context, scene, actor);
	for (const note of show.notes) {
		const rise = show.reduced ? 0 : Math.max(0, 1 - (now - note.from) / 260) * 8 + Math.round(Math.sin(now / 420));
		drawLight(context, rgbOf(PARCEL_SHADES.text[1]), note.at.x, note.at.y + rise, 14, 14, 0.5);
		drawProp(context, scene, note.prop, note.at.x, note.at.y + rise, note.from);
	}
}

/** A few specks of dust in the light, each on its own slow way up. */
function drawMotes(context: Context, { show, paint, width, height, now }: Scene): void {
	const time = show.reduced ? 0 : now;
	context.fillStyle = paint.isLight ? `rgb(${paint.accent.join(" ")})` : paint.text;
	for (let i = 0; i < MOTES; i += 1) {
		const seed = hashOf(`mote ${i}`);
		const x = ((seed % 997) / 997) * width + Math.sin(time / 5200 + seed) * 7;
		const y = height - ((((seed >>> 10) % 991) / 991) * height + (time / 1000) * (0.9 + (seed % 5) * 0.35)) % height;
		context.globalAlpha = 0.09 + 0.09 * Math.sin(time / 1700 + (seed % 17));
		context.fillRect(Math.round(x), Math.round(y), 1, 1);
	}
	context.globalAlpha = 1;
}

/** Dots along a curve, a fixed distance apart, leaving both ends free. */
function dots(context: Context, curve: Curve, shift: number, free: number, size: (index: number) => number): void {
	const length = lengthOfCurve(curve);
	let index = 0;
	for (let at = free + (shift % PATH_DOT_GAP); at < length - free; at += PATH_DOT_GAP) {
		const { x, y } = pointOn(curve, at / length);
		const side = size(index);
		context.fillRect(Math.round(x), Math.round(y), side, side);
		index += 1;
	}
}

/** Who works for whom stays faintly visible while someone works. */
function drawRestingPath(context: Context, { show, paint, now }: Scene, actor: Actor): void {
	const parent = actor.parentId ? show.actors.get(actor.parentId) : undefined;
	const { rest } = actor.machine;
	if (!parent || rest === "idle" || rest === "error" || show.paths.has(actor.id) || stateOf(actor.machine, now) === "spawning") return;
	context.globalAlpha = paint.isLight ? 0.3 : 0.26;
	context.fillStyle = paint.muted;
	dots(context, curveBetween(show.coreOf(parent, now), show.coreOf(actor, now)), 0, 24, () => 1);
	context.globalAlpha = 1;
}

function drawPaths(context: Context, { show, paint, now }: Scene): void {
	for (const path of show.paths.values()) {
		const [from, to] = [show.actors.get(path.from), show.actors.get(path.to)];
		if (!from || !to) continue;
		context.globalAlpha = Show.pathStrength(path, now) * 0.7;
		context.fillStyle = path.shades[paint.isLight ? 2 : 1];
		const shift = show.reduced ? 0 : Math.floor(now / 45);
		dots(context, curveBetween(show.coreOf(from, now), show.coreOf(to, now)), shift, 18, () => 1);
	}
	context.globalAlpha = 1;
}

/** A band of light running outwards, made of blocks: bright at its edge, thinning out behind it. */
function drawWaves(context: Context, { show, now, sprites, paint }: Scene, lead: Actor | undefined): void {
	if (!lead) return;
	context.fillStyle = paint.isLight ? `rgb(${paint.accent.join(" ")})` : `rgb(${sprites.atlas.cast[lead.cast].light})`;
	for (const wave of show.waves) {
		const age = (now - wave.at) / WAVE_MS;
		// Fast at first, then slowing down, like a ring on water.
		const radius = WAVE_REACH * (1 - (1 - age) ** 1.8);
		const band = 10 + radius * 0.22;
		const strength = (1 - age) ** 1.3 * (paint.isLight ? 0.6 : 0.8);
		const rows = Math.ceil((radius * WAVE_TILT) / WAVE_BLOCK);
		const columns = Math.ceil(radius / WAVE_BLOCK);
		const [left, top] = [Math.round(wave.x), Math.round(wave.y)];
		for (let row = -rows; row <= rows; row += 1) {
			for (let column = -columns; column <= columns; column += 1) {
				const inside = radius - Math.hypot(column, row / WAVE_TILT) * WAVE_BLOCK;
				if (inside < 0 || inside > band) continue;
				const alpha = Math.round((1 - inside / band) ** 1.5 * strength * 8) / 8;
				if (alpha === 0) continue;
				context.globalAlpha = alpha;
				context.fillRect(left + column * WAVE_BLOCK, top + row * WAVE_BLOCK, WAVE_BLOCK, WAVE_BLOCK);
			}
		}
	}
	context.globalAlpha = 1;
}

/** How high someone hovers just now, and whether a breath makes it a row taller. */
function breathOf({ show, now }: Scene, actor: Actor): { readonly lift: number; readonly tall: number } {
	const hovers = HOVERS.has(actor.cast);
	if (show.reduced) return { lift: hovers ? 3 : 0, tall: 0 };
	const pace = 1500 + (actor.seed % 700);
	const swing = Math.sin(((now + (actor.seed % 5000)) / pace) * Math.PI);
	const asleep = show.dozes(actor, now);
	if (hovers) return { lift: 3 + Math.round(swing * (asleep || actor.machine.rest === "error" ? 1 : 2)), tall: 0 };
	return { lift: 0, tall: swing > 0.35 ? 1 : 0 };
}

/** A little of its own light on the ground, and its shadow, smaller the higher it is. */
function drawGround(context: Context, scene: Scene, actor: Actor): void {
	const { show, paint, now } = scene;
	const at = show.placeOf(actor, now);
	const body = show.bodyOf(actor, now);
	const awake = actor.machine.rest === "idle" ? 0.4 : 1;
	const [rx, ry] = actor.leads ? [34, 11] : [24, 8];
	const presence = Math.max(0, 1 + body.tall / 44);
	drawLight(context, rgbOf(show.sheetOf(actor).light), at.x, at.y, rx, ry, ((paint.isLight ? 0.3 : 0.24) * awake + actor.glow * 0.3) * presence);
	const lift = breathOf(scene, actor).lift - body.y;
	const half = Math.max(2, Math.round((actor.leads ? 15 : 12) * presence - lift * 0.6));
	context.globalAlpha = paint.isLight ? 0.2 : 0.5;
	context.fillStyle = paint.isLight ? paint.text : "#000000";
	const [x, y] = [Math.round(at.x), Math.round(at.y)];
	context.fillRect(x - half + 2, y - 1, half * 2 - 4, 1);
	context.fillRect(x - half, y, half * 2, 1);
	context.fillRect(x - half + 2, y + 1, half * 2 - 4, 1);
	context.globalAlpha = 1;
}

function drawActor(context: Context, scene: Scene, actor: Actor): void {
	const { show, sprites, now, selected } = scene;
	const sheet = show.sheetOf(actor);
	const pose = show.poseOf(actor, now);
	let since = posedSince.get(actor);
	if (since?.pose !== pose) {
		since = { pose, at: now };
		posedSince.set(actor, since);
	}
	const clip = sheet.poses[pose];
	const frame = frameOf(clip, show.reduced ? 0 : now - since.at + (clip.loop ? actor.seed % 900 : 0));
	const image = sprites.shade(actor.cast, actor.seed);
	const at = show.placeOf(actor, now);
	const body = show.bodyOf(actor, now);
	const breath = breathOf(scene, actor);
	const x = Math.round(at.x + body.x);
	const foot = Math.round(at.y + body.y) - breath.lift;

	if (actor.glow > 0) {
		const core = show.coreOf(actor, now);
		const strength = actor.glow * (scene.paint.isLight ? 0.5 : 0.62);
		drawLight(context, rgbOf(sheet.light), core.x + body.x, core.y + body.y - breath.lift, actor.leads ? 36 : 26, actor.leads ? 36 : 26, strength);
	}
	if (frame && image) {
		const tall = Math.round(body.tall) + breath.tall;
		const height = Math.max(3, sheet.cell + tall);
		const width = Math.max(8, sheet.cell - Math.round(tall * (tall < -20 ? 0.35 : 0.6)));
		const up = Math.round((sheet.foot.y * height) / sheet.cell);
		const lean = Math.round(body.lean) * actor.facing;
		context.save();
		context.translate(x, foot - up);
		context.scale(actor.facing, 1);
		if (actor.stopped) context.globalAlpha = 0.55;
		drawLeaning(context, image, frame, -Math.round(width / 2), width, height, lean);
		context.restore();
	}
	if (selected === actor.id) drawBrackets(context, scene, at.x, at.y, sheet.cell);
}

/** Leaning shifts whole bands of rows sideways, the head the furthest, so every pixel stays a pixel. */
function drawLeaning(context: Context, image: CanvasImageSource, frame: Frame, left: number, width: number, height: number, lean: number): void {
	const bands = Math.abs(lean) + 1;
	const step = Math.sign(lean);
	for (let band = 0; band < bands; band += 1) {
		const from = Math.round((band * height) / bands);
		const to = Math.round(((band + 1) * height) / bands);
		const [top, bottom] = [Math.round((from * frame.h) / height), Math.round((to * frame.h) / height)];
		if (to > from && bottom > top) context.drawImage(image, frame.x, frame.y + top, frame.w, bottom - top, left + (lean - band * step), from, width, to - from);
	}
}

/** Four corners round whoever's log is open. */
function drawBrackets(context: Context, { paint }: Scene, x: number, y: number, cell: number): void {
	const half = Math.round(cell / 2) + 1;
	const [left, right, top, bottom] = [Math.round(x) - half, Math.round(x) + half, Math.round(y) - cell, Math.round(y) + 4];
	context.fillStyle = `rgb(${paint.accent.join(" ")})`;
	for (const [cx, cy, dx, dy] of [
		[left, top, 1, 1],
		[right, top, -1, 1],
		[left, bottom, 1, -1],
		[right, bottom, -1, -1],
	] as const) {
		context.fillRect(dx === 1 ? cx : cx - 6, cy, 6, 1);
		context.fillRect(dx === 1 ? cx : cx - 1, dy === 1 ? cy : cy - 5, 1, 6);
	}
}

function drawParticles(context: Context, scene: Scene): void {
	for (const particle of scene.show.particles) {
		const at = particleAt(particle, scene.now);
		if (!at) continue;
		// Three steps of fading, not a ramp.
		context.globalAlpha = at.age > 0.85 ? 0.35 : at.age > 0.6 ? 0.7 : 1;
		if (particle.prop) {
			if (particle.prop === "dust" && scene.paint.isLight) {
				context.fillStyle = scene.paint.muted;
				context.fillRect(Math.round(at.x), Math.round(at.y), 2, 2);
			}
			drawProp(context, scene, particle.prop, at.x, at.y, particle.from);
			continue;
		}
		context.fillStyle = particle.color;
		context.fillRect(Math.round(at.x - at.size / 2), Math.round(at.y - at.size / 2), at.size, at.size);
	}
	context.globalAlpha = 1;
}

function drawPackets(context: Context, scene: Scene): void {
	const { show, now, paint } = scene;
	for (const packet of show.packets) {
		const { x, y } = pointOn(packet.curve, Show.along(packet, now));
		const glow = rgbOf(PARCEL_SHADES[packet.parcel][1]);
		drawLight(context, glow, x, y, 15, 15, paint.isLight ? 0.6 : 0.75);
		drawProp(context, scene, propOf(packet.parcel), x, y, packet.at);
	}
}

/** What shows over a head: a question for the user, words, sleep. */
function drawOverhead(context: Context, scene: Scene, actor: Actor): void {
	const { show, paint, now } = scene;
	const sheet = show.sheetOf(actor);
	const at = show.placeOf(actor, now);
	const lift = breathOf(scene, actor).lift - Math.min(0, show.bodyOf(actor, now).y);
	const x = Math.round(at.x) + (sheet.head.x - sheet.cell / 2) * actor.facing;
	const y = Math.round(at.y) + sheet.head.y - sheet.foot.y - lift;
	if (actor.asks) {
		const questionX = x - (actor.leads ? 7 * actor.facing : 0);
		const bob = show.reduced ? 0 : Math.round(Math.sin(now / 260) * 1.4);
		drawLight(context, paint.amber, questionX, y - 8 + bob, 16, 16, 0.6);
		drawProp(context, scene, "question", questionX, y - 8 + bob, 0);
	} else if (now < actor.bubbleUntil) {
		drawBubble(context, scene, x + actor.facing * 9, y - 3);
	} else if (show.dozes(actor, now) && !actor.stopped) {
		drawProp(context, scene, "zzz", x + actor.facing * 13, y + 5, actor.idleSince);
	}
}

/** A speech bubble with three dots, one of them always on the move. */
function drawBubble(context: Context, { show, paint, now }: Scene, x: number, y: number): void {
	const [left, top] = [Math.round(x) - 7, Math.round(y) - 5];
	context.fillStyle = paint.muted;
	context.fillRect(left + 1, top, 13, 9);
	context.fillRect(left, top + 1, 15, 7);
	context.fillRect(left + 4, top + 9, 2, 2);
	context.fillStyle = paint.surface;
	context.fillRect(left + 1, top + 1, 13, 7);
	context.fillRect(left + 4, top + 8, 1, 1);
	context.fillStyle = paint.text;
	const up = show.reduced ? -1 : Math.floor(now / 170) % 4;
	for (let i = 0; i < 3; i += 1) context.fillRect(left + 3 + i * 4, top + (i === up ? 2 : 4), 2, 2);
}
