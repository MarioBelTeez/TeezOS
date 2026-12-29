import type { CharacterSettings } from "../../../shared/agent-characters.ts";
import { castFor, type Atlas, type CastId, type CastSheet, type Pose, type Prop } from "./cast.ts";
import { POSE_OF, gesture, machineAt, rest, restOf, settled, stateOf, type CharacterState, type Machine } from "./character.ts";
import type { Parcel, WorldEvent } from "./events.ts";
import type { Spots } from "./layout.ts";
import type { Member } from "./members.ts";
import { NO_OFFSET, RELEASE_MS, SWELL_PEAK_MS, ease, hashOf, lengthOf, offsetAt, type Move, type MoveName, type Offset } from "./motion.ts";
import { MAX_PARTICLES, PARCEL_SHADES, SUCCESS_SHADES, TOOL_SHADES, burst, gather, isOver, type Particle, type Shades } from "./particles.ts";
import { curveBetween, flightMs, lengthOfCurve, pointOn, type Curve, type Point } from "./paths.ts";

/**
 * One stage of the live map while it plays: who stands where, and what is
 * under way between them. `update` takes over what the tree says at once and
 * turns events into gestures and flights; `step` moves time on. Nothing here
 * draws or waits for anything, and nothing here is needed to know how an agent
 * is doing: a flight that is dropped changes nobody's state.
 */

/** How long someone takes to walk over to a new place. The names in the page glide along (WorldStage.tsx). */
export const GLIDE_MS = 560;
const LISTEN_AFTER_MS = 120;
const SEND_MS = 640;
const RECEIVE_MS = 520;
const CHEER_MS = 1000;
const BUBBLE_MS = 1900;
const MOOD_MS = 1300;
/** Tasks handed out in a row leave this far apart. */
const HAND_OUT_MS = 170;
/** A flight that could only start this late is left out: by then it is old news. */
const MAX_LAG_MS = 2600;
const MAX_CUES = 60;
/** At most one flying gear in this time per agent; quicker steps are one gesture. */
const GEAR_EVERY_MS = 620;
const TRAIL_EVERY = 3.5;
const PATH_FADE_MS = 700;
/** The wave of light: how long it runs and how far, in art pixels. */
export const WAVE_MS = 1150;
export const WAVE_REACH = 170;
/** The stage stays awake a little after the last thing that happened. */
const LINGER_MS = 16_000;
const ANSWER_MS = 3200;

export type Actor = {
	readonly id: string;
	readonly cast: CastId;
	readonly parentId: string | null;
	readonly leads: boolean;
	/** Which of a few shades of its character it wears, and where in its rhythm it starts. */
	readonly seed: number;
	home: Point;
	came: { readonly from: Point; readonly at: number } | null;
	machine: Machine;
	asks: boolean;
	stopped: boolean;
	/** Sprites are drawn looking right; -1 turns them round. */
	facing: -1 | 1;
	move: Move | null;
	/** A face that goes with the moment, over the one its state would have. */
	face: { readonly pose: Pose; readonly from: number; readonly until: number } | null;
	/** 0 to 1: how bright its core is, and what it goes back to. */
	glow: number;
	glowUntil: number;
	bubbleUntil: number;
	blinkAt: number;
	blinkUntil: number;
	fidgetAt: number;
	/** Since when it has had nothing to do. */
	idleSince: number;
	/** When it is done with the gesture it is in, so the next one waits its turn. */
	freeAt: number;
	gearAt: number;
};

export type Packet = { readonly from: string; readonly to: string; readonly parcel: Parcel; readonly at: number; readonly ms: number; curve: Curve; trail: number };
/** The dotted path between an agent and whoever started it. */
export type Path = { readonly from: string; readonly to: string; readonly shades: Shades; readonly until: number; readonly since: number };
export type Wave = { readonly x: number; readonly y: number; readonly at: number };
/** Something held still for a moment: a parcel when nothing may move, or the finished answer over its chat. */
export type Note = { readonly prop: Prop; readonly at: Point; readonly from: number; readonly until: number };

export type Activity =
	/** Something moves: draw every frame. */
	| "busy"
	/** Only breathing and working: a few drawn frames a second. */
	| "calm"
	/** Everyone sleeps or stands still: nothing to draw until something happens. */
	| "still";

const PROP_OF: Readonly<Record<Parcel, Prop>> = { instruction: "instruction", text: "document", picture: "picture", failure: "shard" };
export const propOf = (parcel: Parcel): Prop => PROP_OF[parcel];

export class Show {
	readonly actors = new Map<string, Actor>();
	packets: Packet[] = [];
	particles: Particle[] = [];
	paths = new Map<string, Path>();
	waves: Wave[] = [];
	notes: Note[] = [];
	/** Nothing may move (the user asked their system for that): changes show at once, parcels as still pictures. */
	reduced = false;
	#cues: { readonly ids: readonly string[]; readonly at: number; readonly run: (now: number) => void }[] = [];
	#members: readonly Member[] = [];
	#aliveUntil = 0;
	readonly #atlas: Atlas;
	readonly #random: () => number;

	constructor(atlas: Atlas, random: () => number) {
		this.#atlas = atlas;
		this.#random = random;
	}

	/** Takes over a new look at the tree. `at` is the time of day the tree uses, `now` the stage's own clock. */
	update(members: readonly Member[], asking: ReadonlySet<string>, events: readonly WorldEvent[], spots: Spots, now: number, at: number, characters?: CharacterSettings): void {
		for (const event of events) {
			if (event.type === "agent.started" && this.#members.some((member) => member.id === event.id)) this.#interrupt(event.id, now);
		}
		this.#members = members;
		const root = members.find((member) => member.parentId === null);
		for (const member of members) {
			const spot = spots.get(member.id);
			if (!spot) continue;
			const known = this.actors.get(member.id);
			// Inherit the model through nested agents, never the parent's random character.
			let owner = member;
			for (let depth = 0; depth < members.length && owner.node.kind === "subagent" && (!owner.node.model || owner.node.model === "inherit"); depth++) {
				const parentId = owner.parentId;
				const parent = members.find(other => other.id === parentId) ?? root;
				if (!parent || parent === owner) break;
				owner = parent;
			}
			// A Codex run says which model it is on a few seconds in.
			const model = owner.node.model || (owner.node.kind === "codex" ? "codex" : "");
			const cast = castFor(model, member.leads, characters, member.id);
			const actor = known && known.cast === cast && stateOf(known.machine, now) !== "despawning" ? known : this.#enter(member, cast, spot, now);
			const asks = member.node.status === "running" && asking.has(member.id);
			const next = restOf(member, members, asks, at);
			if (next !== actor.machine.rest || (asks && !actor.asks)) {
				actor.idleSince = now;
				this.#wake(now);
			}
			if (asks && !actor.asks) this.#cue([actor.id], now, (t) => this.#go(actor, "hop", t));
			actor.asks = asks;
			actor.stopped = member.node.status === "cancelled";
			actor.machine = rest(actor.machine, next);
			this.#walk(actor, spot, now);
			// Left to itself, everyone looks towards whoever they work for.
			const lead = spots.get(member.parentId ?? root?.id ?? "");
			if (!known && lead && lead.x !== spot.x) actor.facing = lead.x > spot.x ? 1 : -1;
		}
		for (const event of events) this.#play(event, now);
	}

	/** Everyone at their places in the state they are in, with nothing under way: the first look, or the first after a while. */
	settle(now: number): void {
		this.#cues = [];
		this.packets = [];
		this.particles = [];
		this.waves = [];
		this.notes = [];
		this.paths.clear();
		for (const actor of this.actors.values()) {
			if (!this.#members.some((member) => member.id === actor.id)) {
				this.actors.delete(actor.id);
				continue;
			}
			actor.machine = settled(actor.machine);
			actor.move = null;
			actor.face = null;
			actor.came = null;
			actor.glow = 0;
			actor.glowUntil = 0;
			actor.bubbleUntil = 0;
			actor.blinkUntil = 0;
			actor.freeAt = now;
			actor.idleSince = now;
		}
		this.#aliveUntil = now;
	}

	/** Everyone who is walking arrives at once. */
	land(): void {
		for (const actor of this.actors.values()) actor.came = null;
	}

	/** Moves time on to `now`; `ms` is how long it has been. */
	step(now: number, ms: number): void {
		for (;;) {
			const next = this.#cues.findIndex((cue) => cue.at <= now);
			if (next === -1) break;
			const [cue] = this.#cues.splice(next, 1);
			cue?.run(now);
		}
		this.#fly(now);
		this.particles = this.particles.filter((particle) => !isOver(particle, now));
		this.waves = this.waves.filter((wave) => now - wave.at < WAVE_MS);
		this.notes = this.notes.filter((note) => now < note.until);
		for (const [key, path] of this.paths) if (now > path.until + PATH_FADE_MS) this.paths.delete(key);
		for (const actor of this.actors.values()) this.#live(actor, now, ms);
	}

	activity(now: number): Activity {
		if (this.reduced) return this.notes.length > 0 || this.paths.size > 0 || this.#anyGesture(now) ? "calm" : "still";
		if (this.packets.length + this.particles.length + this.waves.length + this.notes.length + this.#cues.length + this.paths.size > 0) return "busy";
		let awake = now < this.#aliveUntil;
		for (const actor of this.actors.values()) {
			if (actor.move || actor.came || actor.glow > 0.02 || actor.machine.gesture) return "busy";
			if (actor.machine.rest === "working" || actor.machine.rest === "thinking" || actor.machine.rest === "waiting" || actor.machine.rest === "sleeping") awake = true;
			if (now < actor.blinkUntil) awake = true;
		}
		return awake ? "calm" : "still";
	}

	/** The pointer or the keyboard is on someone: it notices. */
	greet(id: string, now: number): void {
		const actor = this.actors.get(id);
		if (!actor || this.reduced || actor.move || stateOf(actor.machine, now) !== actor.machine.rest) return;
		actor.idleSince = now;
		this.#wake(now);
		this.#go(actor, actor.machine.rest === "working" ? "tap" : "hop", now);
	}

	dozes(actor: Actor, now: number): boolean {
		return stateOf(actor.machine, now) === "sleeping";
	}

	/** Which drawing someone is shown with, and since when. */
	poseOf(actor: Actor, now: number): Pose {
		if (actor.face && now >= actor.face.from && now < actor.face.until) return actor.face.pose;
		const state = stateOf(actor.machine, now);
		if (this.dozes(actor, now)) return "rest";
		const pose = POSE_OF[state];
		return pose === "idle" && now < actor.blinkUntil ? "blink" : pose;
	}

	state(id: string, now: number): CharacterState | null {
		const actor = this.actors.get(id);
		return actor ? stateOf(actor.machine, now) : null;
	}

	/** Where someone's feet are: on the way over, or at home. */
	placeOf(actor: Actor, now: number): Point {
		if (!actor.came) return actor.home;
		const t = ease((now - actor.came.at) / GLIDE_MS);
		return { x: actor.came.from.x + (actor.home.x - actor.came.from.x) * t, y: actor.came.from.y + (actor.home.y - actor.came.from.y) * t };
	}

	bodyOf(actor: Actor, now: number): Offset {
		return (actor.move ? offsetAt(actor.move, now) : null) ?? NO_OFFSET;
	}

	/** The middle of its chest, where parcels leave and land. */
	coreOf(actor: Actor, now: number): Point {
		const { core, foot, cell } = this.sheetOf(actor);
		const at = this.placeOf(actor, now);
		// A body stands and turns round on the middle of its cell; a tail may end beside it.
		return { x: at.x + (core.x - cell / 2) * actor.facing, y: at.y + core.y - foot.y };
	}

	sheetOf(actor: Actor): CastSheet {
		return this.#atlas.cast[actor.cast];
	}

	/** How strongly a path shows, 0 to 1. */
	static pathStrength(path: Path, now: number): number {
		return Math.min(1, (now - path.since) / 160) * Math.min(1, Math.max(0, 1 - (now - path.until) / PATH_FADE_MS));
	}

	#anyGesture(now: number): boolean {
		return [...this.actors.values()].some((actor) => actor.machine.gesture !== null && now < actor.machine.gesture.until);
	}

	#enter(member: Member, cast: CastId, spot: Point, now: number): Actor {
		const seed = hashOf(member.id);
		const actor: Actor = {
			id: member.id,
			cast,
			parentId: member.parentId,
			leads: member.leads,
			seed,
			home: spot,
			came: null,
			machine: machineAt("idle"),
			asks: false,
			stopped: false,
			facing: seed % 2 === 0 ? 1 : -1,
			move: null,
			face: null,
			glow: 0,
			glowUntil: 0,
			bubbleUntil: 0,
			blinkAt: now + 800 + this.#random() * 3000,
			blinkUntil: 0,
			fidgetAt: now + 2500 + this.#random() * 7000,
			idleSince: now,
			freeAt: now,
			gearAt: 0,
		};
		this.actors.set(member.id, actor);
		return actor;
	}

	#walk(actor: Actor, spot: Point, now: number): void {
		if (actor.home.x === spot.x && actor.home.y === spot.y) return;
		actor.came = this.reduced ? null : { from: this.placeOf(actor, now), at: now };
		actor.home = spot;
	}

	#play(event: WorldEvent, now: number): void {
		this.#wake(now);
		switch (event.type) {
			case "agent.spawned":
				return this.#withActor(event.id, (actor) => {
					if (this.reduced) return;
					actor.machine = gesture(actor.machine, "spawning", now, lengthOf("arrive"));
					actor.freeAt = now + lengthOf("arrive");
					this.#go(actor, "arrive", now);
					const { light } = this.sheetOf(actor);
					this.#add(burst(actor.home, now, this.#random, { count: 12, speed: 46, life: 520, shades: lightShades(light), lift: 26, gravity: 90 }));
				});
			case "agent.assigned":
				return this.#withActor(event.id, (actor) => this.#face(actor, event.by));
			case "agent.started":
				return this.#withActor(event.id, (actor) => {
					actor.idleSince = now;
					if (stateOf(actor.machine, now) === "spawning" || this.reduced) return;
					this.#go(actor, "hop", now);
				});
			case "agent.progress":
				return this.#withActor(event.id, (actor) => this.#progress(actor, event.tools, event.says, now));
			case "agent.message_sent":
				return this.#send(event.from, event.to, event.parcel, now);
			case "agent.message_received":
				return this.#withActor(event.id, (actor) => this.#receive(actor, event.from, event.parcel, now));
			case "agent.completed":
				// Those who report to someone cheer once their result is on its way; a chat on its own does so now.
				return this.#withActor(event.id, (actor) => {
					actor.idleSince = now;
					if (actor.parentId === null && !actor.leads) this.#cheer(actor, now);
				});
			case "agent.failed":
				return this.#withActor(event.id, (actor) => {
					actor.idleSince = now;
					if (this.reduced) return;
					this.#cue([actor.id], Math.max(now, actor.freeAt), (t) => {
						actor.machine = gesture(actor.machine, "error", t, lengthOf("shake"));
						this.#go(actor, "shake", t);
						this.#add(burst(this.coreOf(actor, t), t, this.#random, { count: 9, speed: 58, life: 620, shades: PARCEL_SHADES.failure, gravity: 120, lift: 26 }));
					});
					actor.freeAt = Math.max(now, actor.freeAt) + lengthOf("shake") * 0.8;
				});
			case "agent.cancelled":
				this.#interrupt(event.id, now);
				return this.#withActor(event.id, (actor) => {
					actor.idleSince = now;
					if (this.reduced) return;
					this.#go(actor, "tap", now);
					this.#puff(actor, now);
				});
			case "agent.removed":
				this.#interrupt(event.id, now);
				return this.#withActor(event.id, (actor) => {
					if (this.reduced) {
						this.actors.delete(event.id);
						return;
					}
					actor.machine = gesture(actor.machine, "despawning", now, lengthOf("leave"));
					this.#go(actor, "leave", now);
					this.#puff(actor, now + 160);
				});
			case "orchestrator.synthesizing":
				return this.#withActor(event.id, (actor) => this.#synthesize(actor, event.from, now));
			case "workflow.completed":
				return this.#withActor(event.id, (actor) => {
					const at = Math.max(now, actor.freeAt);
					this.#cue([actor.id], at, (t) => {
						this.#cheer(actor, t);
						actor.machine = gesture(actor.machine, "completed", t, ANSWER_MS * 0.7);
						this.#present(actor, t);
					});
				});
		}
	}

	/** A retry may reuse the id, so discard anything still due from the old run. */
	#interrupt(id: string, now: number): void {
		this.#cues = this.#cues.filter((cue) => !cue.ids.includes(id));
		this.packets = this.packets.filter((packet) => (packet.from !== id && packet.to !== id) || !this.#fizzle(packet, now));
		const actor = this.actors.get(id);
		if (!actor) return;
		actor.machine = machineAt(actor.machine.rest);
		actor.face = null;
		actor.move = null;
		actor.freeAt = now;
		actor.glowUntil = now;
		actor.bubbleUntil = now;
	}

	#withActor(id: string, run: (actor: Actor) => void): void {
		const actor = this.actors.get(id);
		if (actor) run(actor);
	}

	#wake(now: number): void {
		this.#aliveUntil = Math.max(this.#aliveUntil, now + LINGER_MS);
	}

	/** Something for a little later. When events outrun the show, the oldest plans go first. */
	#cue(ids: readonly string[], at: number, run: (now: number) => void): void {
		if (this.#cues.length >= MAX_CUES) this.#cues.shift();
		this.#cues.push({ ids, at, run });
	}

	#add(more: readonly Particle[]): void {
		this.particles.push(...more.slice(0, Math.max(0, MAX_PARTICLES - this.particles.length)));
	}

	#go(actor: Actor, name: MoveName, now: number, side: -1 | 1 = actor.facing): void {
		if (this.reduced || (actor.move?.name === "leave" && name !== "leave")) return;
		actor.move = { name, from: now, side };
	}

	#light(actor: Actor, now: number, ms: number): void {
		actor.glowUntil = Math.max(actor.glowUntil, now + ms);
	}

	#face(actor: Actor, towards: string): void {
		const other = this.actors.get(towards);
		if (other && Math.abs(other.home.x - actor.home.x) > 4) actor.facing = other.home.x > actor.home.x ? 1 : -1;
	}

	#pathOf(from: string, to: string): string {
		return this.actors.get(from)?.parentId === to ? from : to;
	}

	#send(from: string, to: string, parcel: Parcel, now: number): void {
		const [sender, receiver] = [this.actors.get(from), this.actors.get(to)];
		if (!sender || !receiver) return;
		if (this.reduced) {
			const curve = curveBetween(this.coreOf(sender, now), this.coreOf(receiver, now));
			this.paths.set(this.#pathOf(from, to), { from, to, shades: PARCEL_SHADES[parcel], since: now, until: now + MOOD_MS });
			this.notes.push({ prop: PROP_OF[parcel], at: pointOn(curve, 0.5), from: now, until: now + MOOD_MS });
			return;
		}
		const isTask = parcel === "instruction";
		const at = Math.max(now, sender.freeAt, isTask ? receiver.freeAt - RELEASE_MS : 0);
		if (at - now > MAX_LAG_MS) {
			if (!isTask && parcel !== "failure") this.#cheer(sender, now);
			return;
		}
		sender.freeAt = isTask ? at + HAND_OUT_MS : at + RELEASE_MS;
		const flight = this.#flightMs(sender, receiver, now);
		// Whoever gets a task has to have it before it can answer.
		if (isTask) {
			receiver.freeAt = at + RELEASE_MS + flight + RECEIVE_MS * 0.7;
			receiver.machine = gesture(receiver.machine, "listening", now, at + RELEASE_MS + flight - now);
		}
		this.#cue([from, to], at, (t) => {
			this.#face(sender, to);
			// Several tasks in a row are one long gesture, not a fit of the shakes.
			if (sender.move?.name !== "launch" || t - sender.move.from > RELEASE_MS) this.#go(sender, "launch", t);
			sender.machine = gesture(sender.machine, "sending", t, SEND_MS);
			this.#light(sender, t, SEND_MS);
			this.#add(gather(this.#handOf(sender, receiver, t), t, this.#random, PARCEL_SHADES[parcel], 7, 13));
		});
		this.#cue([from, to], at + LISTEN_AFTER_MS, (t) => {
			this.#face(receiver, from);
			receiver.machine = gesture(receiver.machine, "listening", t, RELEASE_MS + flight);
		});
		this.#cue([from, to], at + RELEASE_MS, (t) => {
			const curve = this.#curve(sender, receiver, t);
			const ms = flightMs(lengthOfCurve(curve));
			this.packets.push({ from, to, parcel, at: t, ms, curve, trail: 0 });
			this.paths.set(this.#pathOf(from, to), { from, to, shades: PARCEL_SHADES[parcel], since: t, until: t + ms });
		});
		if (!isTask && parcel !== "failure") this.#cue([from, to], at + SEND_MS + 60, (t) => this.#cheer(sender, t));
	}

	/** A parcel starts at the hand held out towards the receiver, not inside the sender. */
	#handOf(sender: Actor, receiver: Actor, now: number): Point {
		const [a, b] = [this.coreOf(sender, now), this.coreOf(receiver, now)];
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		const reach = sender.leads ? 22 : 16;
		return { x: a.x + ((b.x - a.x) / length) * reach, y: a.y + ((b.y - a.y) / length) * reach };
	}

	#curve(sender: Actor, receiver: Actor, now: number): Curve {
		return curveBetween(this.#handOf(sender, receiver, now), this.coreOf(receiver, now));
	}

	#flightMs(sender: Actor, receiver: Actor, now: number): number {
		return flightMs(lengthOfCurve(this.#curve(sender, receiver, now)));
	}

	#fly(now: number): void {
		const landed: Packet[] = [];
		this.packets = this.packets.filter((packet) => {
			const [sender, receiver] = [this.actors.get(packet.from), this.actors.get(packet.to)];
			if (!receiver || stateOf(receiver.machine, now) === "despawning") return !this.#fizzle(packet, now);
			// Both ends may be walking: the flight follows them.
			if (sender) packet.curve = this.#curve(sender, receiver, now);
			const t = ease((now - packet.at) / packet.ms) * 0.55 + Math.min(1, (now - packet.at) / packet.ms) * 0.45;
			const shades = PARCEL_SHADES[packet.parcel];
			for (const length = lengthOfCurve(packet.curve); packet.trail < t * length; packet.trail += TRAIL_EVERY) {
				const at = pointOn(packet.curve, packet.trail / length);
				const color = shades[Math.floor(packet.trail / TRAIL_EVERY) % 2 === 0 ? 1 : 0];
				this.#add([{ ...at, vx: (this.#random() - 0.5) * 7, vy: (this.#random() - 0.5) * 7, gravity: 8, from: now, life: 320 + this.#random() * 220, size: 2, color }]);
			}
			if (now < packet.at + packet.ms) return true;
			landed.push(packet);
			return false;
		});
		for (const { to, from, parcel } of landed) this.#play({ type: "agent.message_received", id: to, from, parcel }, now);
	}

	/** How far along its path a parcel is: thrown quickly, then carried. */
	static along(packet: Packet, now: number): number {
		const t = Math.min(1, (now - packet.at) / packet.ms);
		return ease(t) * 0.55 + t * 0.45;
	}

	/** A parcel whose receiver is gone comes apart where it is. */
	#fizzle(packet: Packet, now: number): true {
		this.#add(burst(pointOn(packet.curve, Show.along(packet, now)), now, this.#random, { count: 10, speed: 30, life: 480, shades: PARCEL_SHADES[packet.parcel], gravity: 40 }));
		const key = this.#pathOf(packet.from, packet.to);
		const path = this.paths.get(key);
		if (path) this.paths.set(key, { ...path, until: Math.min(path.until, now) });
		return true;
	}

	#receive(actor: Actor, from: string, parcel: Parcel, now: number): void {
		const sender = this.actors.get(from);
		const core = this.coreOf(actor, now);
		const side = sender ? (sender.home.x > actor.home.x ? -1 : 1) : actor.facing;
		actor.machine = gesture(actor.machine, "receiving", now, RECEIVE_MS);
		if (actor.move?.name !== "swell") this.#go(actor, "catch", now, side);
		this.#light(actor, now, RECEIVE_MS);
		this.#add(burst(core, now, this.#random, { count: 12, speed: 62, life: 480, shades: PARCEL_SHADES[parcel] }));
		if (parcel === "failure") {
			actor.face = { pose: "worry", from: now, until: now + MOOD_MS };
		} else if (parcel !== "instruction") {
			actor.face = { pose: "cheer", from: now, until: now + RECEIVE_MS };
			this.#sparkle(core, now, 5, actor.leads ? 24 : 18);
		}
	}

	#progress(actor: Actor, tools: number, says: boolean, now: number): void {
		if (says) actor.bubbleUntil = now + BUBBLE_MS;
		if (tools === 0 || this.reduced || now < actor.gearAt || stateOf(actor.machine, now) === "spawning") return;
		actor.gearAt = now + GEAR_EVERY_MS;
		if (!actor.move) this.#go(actor, "tap", now);
		const { head, foot } = this.sheetOf(actor);
		for (let i = 0; i < Math.min(2, tools); i += 1) {
			const side = i === 0 ? actor.facing : -actor.facing;
			const at = { x: actor.home.x + side * 13, y: actor.home.y + head.y - foot.y + 12 };
			this.#add([{ ...at, vx: side * 15, vy: -78, gravity: 112, from: now + i * 110, life: 900, size: 2, color: TOOL_SHADES[1], prop: "gear" }]);
			this.#add(burst(at, now + i * 110, this.#random, { count: 4, speed: 26, life: 420, shades: TOOL_SHADES }));
		}
	}

	#sparkle(at: Point, now: number, count: number, radius: number): void {
		this.#add(
			Array.from({ length: count }, (_, index) => {
				const angle = ((index + this.#random() * 0.7) / count) * 2 * Math.PI;
				return {
					x: at.x + Math.cos(angle) * radius * 0.6,
					y: at.y + Math.sin(angle) * radius * 0.6,
					vx: Math.cos(angle) * radius * 1.4,
					vy: Math.sin(angle) * radius * 1.2 - 14,
					gravity: 0,
					from: now + this.#random() * 260,
					life: 560 + this.#random() * 260,
					size: 2,
					color: SUCCESS_SHADES[1],
					prop: "sparkle" as const,
				};
			}),
		);
	}

	#cheer(actor: Actor, now: number): void {
		actor.machine = gesture(actor.machine, "completed", now, CHEER_MS);
		if (this.reduced) return;
		this.#go(actor, "cheer", now);
		this.#sparkle(this.coreOf(actor, now), now, 5, 20);
	}

	#puff(actor: Actor, now: number): void {
		const { x, y } = actor.home;
		this.#add(
			Array.from({ length: 6 }, (_, index) => {
				const side = index % 2 === 0 ? 1 : -1;
				return { x: x + side * (5 + this.#random() * 10), y: y - 1 - this.#random() * 5, vx: side * (14 + this.#random() * 20), vy: -8 - this.#random() * 14, gravity: 0, from: now, life: 460 + this.#random() * 200, size: 2, color: TOOL_SHADES[0], prop: "dust" as const };
			}),
		);
	}

	/** Every result is in: they stream together in the chat's core, it takes them in and lets out a wave of light. */
	#synthesize(root: Actor, from: readonly string[], now: number): void {
		if (this.reduced) return;
		const inbound = [...this.packets.filter((packet) => packet.to === root.id).map((packet) => packet.at + packet.ms - now)];
		// Results still being handed over land first.
		const pending = from.map((id) => {
			const actor = this.actors.get(id);
			return actor && actor.freeAt > now ? actor.freeAt - now + this.#flightMs(actor, root, now) : 0;
		});
		const at = now + Math.min(MAX_LAG_MS, Math.max(0, ...inbound, ...pending) + 320);
		root.freeAt = at + lengthOf("swell");
		this.#cue([root.id, ...from], at, (t) => {
			this.#go(root, "swell", t);
			root.machine = gesture(root.machine, "receiving", t, lengthOf("swell"));
			root.face = { pose: "blink", from: t, until: t + SWELL_PEAK_MS };
			this.#light(root, t, SWELL_PEAK_MS + 500);
			for (const early of [250, 520, 760]) this.#cue([root.id, ...from], t + early, (later) => this.#add(gather(this.coreOf(root, later), later, this.#random, lightShades(this.sheetOf(root).light), 14, 34)));
			for (const id of from) {
				const actor = this.actors.get(id);
				if (!actor) continue;
				this.#face(actor, root.id);
				this.#light(actor, t, 700);
				this.#stream(actor, root, t);
			}
		});
		this.#cue([root.id, ...from], at + SWELL_PEAK_MS, (t) => {
			const core = this.coreOf(root, t);
			root.face = { pose: "cheer", from: t, until: t + 760 };
			this.waves.push({ ...core, at: t });
			this.#add(burst(core, t, this.#random, { count: 22, speed: 120, life: 700, shades: lightShades(this.sheetOf(root).light) }));
			this.#sparkle(core, t, 8, 34);
			// The wave lifts everyone it passes.
			for (const actor of this.actors.values()) {
				const away = Math.hypot(actor.home.x - root.home.x, actor.home.y - root.home.y);
				if (actor.id !== root.id) this.#cue([root.id, ...from], t + Math.min(1, away / WAVE_REACH) * WAVE_MS * 0.6, (later) => !actor.move && this.#go(actor, "hop", later));
			}
		});
	}

	#stream(actor: Actor, root: Actor, now: number): void {
		const shades = lightShades(this.sheetOf(actor).light);
		const core = this.coreOf(actor, now);
		const goal = this.coreOf(root, now);
		this.#add(
			Array.from({ length: 26 }, (_, index) => {
				const from = { x: core.x + (this.#random() - 0.5) * 18, y: core.y + (this.#random() - 0.5) * 18 };
				const straight = curveBetween(from, goal);
				const sway = 0.4 + this.#random() * 1.1;
				const middle = { x: (from.x + goal.x) / 2, y: (from.y + goal.y) / 2 };
				const bend = { x: middle.x + (straight.bend.x - middle.x) * sway, y: middle.y + (straight.bend.y - middle.y) * sway };
				return { ...from, vx: 0, vy: 0, gravity: 0, from: now + index * 17, life: 660 + this.#random() * 120, size: index % 3 === 0 ? 3 : 2, color: shades[index % 4 === 0 ? 0 : 1], path: { from, bend, to: goal } };
			}),
		);
	}

	/** The chat holds up its finished answer. */
	#present(root: Actor, now: number): void {
		const { head, foot } = this.sheetOf(root);
		this.notes.push({ prop: "document", at: { x: root.home.x, y: root.home.y + head.y - foot.y - 9 }, from: now, until: now + ANSWER_MS });
		if (this.reduced) return;
		this.#light(root, now, ANSWER_MS * 0.6);
		for (let i = 0; i < 4; i += 1) this.#cue([root.id], now + 300 + i * 520, (t) => this.#sparkle({ x: root.home.x, y: root.home.y + head.y - foot.y - 6 }, t, 3, 20));
	}

	#live(actor: Actor, now: number, ms: number): void {
		const { gesture: current } = actor.machine;
		if (current && now >= current.until) {
			if (current.state === "despawning") {
				this.actors.delete(actor.id);
				return;
			}
			actor.machine = machineAt(actor.machine.rest);
		}
		if (actor.move && offsetAt(actor.move, now) === null) actor.move = null;
		if (actor.came && now >= actor.came.at + GLIDE_MS) actor.came = null;
		if (actor.face && now >= actor.face.until) actor.face = null;
		const goal = now < actor.glowUntil ? 1 : 0;
		// Lights up quickly, fades slowly.
		actor.glow += (goal - actor.glow) * (1 - Math.exp(-ms / (goal > actor.glow ? 90 : 260)));
		if (goal === 0 && actor.glow < 0.02) actor.glow = 0;
		if (this.reduced || (now >= this.#aliveUntil && (actor.machine.rest === "idle" || actor.machine.rest === "error"))) return;
		this.#fidget(actor, now);
	}

	/** Blinks and small restless things, each to its own rhythm. */
	#fidget(actor: Actor, now: number): void {
		if (now >= actor.blinkAt) {
			const blink = this.sheetOf(actor).poses.blink;
			actor.blinkUntil = now + (1000 * blink.frames.length) / blink.fps;
			// Now and then twice in a row.
			actor.blinkAt = now + (this.#random() < 0.18 ? 300 : 2200 + this.#random() * 4200);
		}
		if (now < actor.fidgetAt) return;
		actor.fidgetAt = now + 4200 + this.#random() * 7000;
		if (actor.move || actor.machine.gesture || this.dozes(actor, now)) return;
		if (actor.asks) {
			actor.fidgetAt = now + 2600 + this.#random() * 800;
			this.#go(actor, "hop", now);
			return;
		}
		if (actor.machine.rest === "error") return;
		if (actor.machine.rest === "working") {
			this.#go(actor, "tap", now);
			return;
		}
		const pick = this.#random();
		if (pick < 0.3) actor.facing = actor.facing === 1 ? -1 : 1;
		else if (pick < 0.65) this.#go(actor, "peek", now, this.#random() < 0.5 ? -1 : 1);
		else if (pick < 0.9) this.#go(actor, "stretch", now);
		else this.#go(actor, "hop", now);
	}
}

/** A character's own light ("r g b") as particle colours. */
export const lightShades = (light: string): Shades => ["#ffffff", `rgb(${light})`, `rgb(${light} / 0.7)`];
