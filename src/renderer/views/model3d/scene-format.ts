/**
 * scene3d: a small JSON format an AI writes in a ```scene3d block (or a
 * .scene3d.json file) and Canvas draws. It is data only: nothing in it can
 * run, load a file or reach the network.
 *
 * Every text here is untrusted. `parseScene` checks each value by hand,
 * copies what it knows into new objects and ignores every other key. Its
 * messages name the value they are about ("parts[3].size: …"), because the
 * chat gets them back to correct itself.
 *
 * No three.js in this file, so it is tested without a GPU and costs nothing
 * at startup. build-scene.ts turns the result into meshes.
 */

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

export const SCENE_LIMITS = {
	/** Characters of JSON. */
	chars: 1_000_000,
	/** Parts in the whole scene, groups included. */
	parts: 2000,
	/** Groups inside groups. */
	depth: 8,
	/** Points of one outline, hole or lathe profile. */
	points: 512,
	/** Those points added up over the scene. */
	totalPoints: 10_000,
	holes: 32,
	/** Raw mesh data, added up over the scene. */
	vertices: 100_000,
	faces: 200_000,
	/** Coordinates and sizes. */
	coordinate: 10_000,
	minSize: 0.0001,
	degrees: 100_000,
	minScale: 0.001,
	maxScale: 1000,
	/** Scales of nested groups multiplied together stay below this (and above 1 divided by it). */
	totalScale: 1_000_000,
	name: 80,
	errors: 8,
} as const;

const DEFAULT_COLOR = "#a3a8b0";

export type PartLook = {
	readonly color: string;
	readonly metalness: number;
	readonly roughness: number;
	readonly opacity: number;
};

export type PartPlace = {
	readonly name: string;
	readonly position: Vec3;
	/** Degrees around x, y and z. */
	readonly rotation: Vec3;
	readonly scale: Vec3;
};

/** Each of these fills a box of `size` = width (x), height (y), depth (z), centred on its position. */
export type SizedShape =
	| { readonly shape: "box" | "sphere" | "cone" | "torus" | "plane"; readonly size: Vec3 }
	/** `top`: how wide the top is next to the bottom, 0 to 1. */
	| { readonly shape: "cylinder"; readonly size: Vec3; readonly top: number };

export type FreeShape =
	| { readonly shape: "extrude"; readonly outline: readonly Vec2[]; readonly holes: readonly (readonly Vec2[])[]; readonly depth: number }
	| { readonly shape: "lathe"; readonly profile: readonly Vec2[] }
	/** Triangles only: four-sided faces are split while parsing. */
	| { readonly shape: "mesh"; readonly vertices: readonly Vec3[]; readonly faces: readonly Vec3[] };

export type SolidPart = PartPlace & { readonly kind: "solid"; readonly look: PartLook; readonly geometry: SizedShape | FreeShape };
export type GroupPart = PartPlace & { readonly kind: "group"; readonly parts: readonly ScenePart[] };
export type ScenePart = SolidPart | GroupPart;

export type SceneModel = { readonly name: string; readonly parts: readonly ScenePart[]; readonly partCount: number };

export type SceneResult = { readonly ok: true; readonly scene: SceneModel } | { readonly ok: false; readonly errors: readonly string[] };

const SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "plane", "extrude", "lathe", "mesh", "group"] as const;

/** The plain colour words a model is likely to use. Anything else is written as #rrggbb. */
const COLOR_NAMES: ReadonlyMap<string, string> = new Map([
	["black", "#000000"],
	["white", "#ffffff"],
	["gray", "#808080"],
	["grey", "#808080"],
	["lightgray", "#d3d3d3"],
	["lightgrey", "#d3d3d3"],
	["darkgray", "#555555"],
	["darkgrey", "#555555"],
	["silver", "#c0c0c0"],
	["red", "#e02020"],
	["darkred", "#8b0000"],
	["orange", "#ff8c00"],
	["gold", "#ffd700"],
	["yellow", "#ffd92e"],
	["green", "#1f9d3a"],
	["lightgreen", "#90ee90"],
	["darkgreen", "#0b5d1e"],
	["lime", "#7be000"],
	["olive", "#808000"],
	["teal", "#008080"],
	["turquoise", "#40e0d0"],
	["cyan", "#00d5e8"],
	["blue", "#2060e0"],
	["lightblue", "#add8e6"],
	["darkblue", "#0b1f7a"],
	["navy", "#000080"],
	["purple", "#7d2fbf"],
	["violet", "#8f5cff"],
	["magenta", "#ff00ff"],
	["pink", "#ff9ec4"],
	["brown", "#7a4a24"],
	["tan", "#d2b48c"],
	["beige", "#f0e6cf"],
	["cream", "#fff5d6"],
]);

type Bag = Readonly<Record<string, unknown>>;

const isBag = (value: unknown): value is Bag => typeof value === "object" && value !== null && !Array.isArray(value);

/** Only what the JSON itself holds: never a value inherited through a "__proto__" key. */
const own = (bag: Bag, key: string): unknown => (Object.hasOwn(bag, key) ? bag[key] : undefined);

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** A value for an error message: short, and on one line. */
function show(value: unknown): string {
	if (value === undefined) return "nothing";
	if (typeof value === "number") return String(value);
	if (typeof value === "string") return `"${value.replace(/\s+/g, " ").slice(0, 24)}${value.length > 24 ? "…" : ""}"`;
	if (Array.isArray(value)) return `a list of ${value.length}`;
	return value === null ? "null" : typeof value === "object" ? "an object" : String(value);
}

/** The smallest and largest scale the groups around a part add up to. */
type ScaleRange = { readonly min: number; readonly max: number };

/** Thrown once there are enough messages; caught in parseScene. */
class Enough extends Error {}

class Checker {
	readonly errors: string[] = [];
	parts = 0;
	points = 0;
	vertices = 0;
	faces = 0;

	fail(where: string, message: string): void {
		this.errors.push(`${where}: ${message}`);
		if (this.errors.length >= SCENE_LIMITS.errors) throw new Enough();
	}

	/** For totals: going on would only repeat it, or cost time on a hostile file. */
	stop(where: string, message: string): never {
		this.errors.push(`${where}: ${message}`);
		throw new Enough();
	}

	number(where: string, value: unknown, min: number, max: number, fallback: number): number {
		if (value === undefined) return fallback;
		if (!isNumber(value) || value < min || value > max) {
			this.fail(where, `expected a number from ${min} to ${max}, got ${show(value)}`);
			return fallback;
		}
		return value;
	}

	/** Exactly `count` numbers, or null after saying what is wrong. */
	numbers(where: string, value: unknown, count: number, min: number, max: number): number[] | null {
		if (!Array.isArray(value) || value.length !== count) {
			this.fail(where, `expected ${count} numbers, got ${show(value)}`);
			return null;
		}
		const bad = value.findIndex((n) => !isNumber(n) || n < min || n > max);
		if (bad >= 0) {
			this.fail(`${where}[${bad}]`, `expected a number from ${min} to ${max}, got ${show(value[bad])}`);
			return null;
		}
		return value as number[];
	}

	vec3(where: string, value: unknown, limit: number): Vec3 {
		if (value === undefined) return [0, 0, 0];
		const n = this.numbers(where, value, 3, -limit, limit);
		return n ? [n[0]!, n[1]!, n[2]!] : [0, 0, 0];
	}

	/** [width, height, depth]; one number means the same in all three. */
	size(where: string, value: unknown): Vec3 {
		const { minSize, coordinate } = SCENE_LIMITS;
		if (value === undefined) {
			this.fail(where, "missing, expected 3 numbers: [width, height, depth]");
			return [1, 1, 1];
		}
		if (typeof value === "number") {
			const n = this.number(where, value, minSize, coordinate, 1);
			return [n, n, n];
		}
		const n = this.numbers(where, value, 3, minSize, coordinate);
		return n ? [n[0]!, n[1]!, n[2]!] : [1, 1, 1];
	}

	/** A plane has no height: [width, depth], or [width, height, depth] with the height ignored. */
	planeSize(where: string, value: unknown): Vec3 {
		const { minSize, coordinate } = SCENE_LIMITS;
		if (Array.isArray(value) && value.length === 3) {
			const n = this.numbers(where, value, 3, 0, coordinate);
			if (!n) return [1, 1, 1];
			if (n[0]! < minSize || n[2]! < minSize) this.fail(where, `width and depth must be at least ${minSize}`);
			return [n[0]!, 1, n[2]!];
		}
		if (typeof value === "number") return this.size(where, value);
		const n = this.numbers(where, value, 2, minSize, coordinate);
		return n ? [n[0]!, 1, n[1]!] : [1, 1, 1];
	}

	scale(where: string, value: unknown): Vec3 {
		const { minScale, maxScale } = SCENE_LIMITS;
		if (value === undefined) return [1, 1, 1];
		if (typeof value === "number") {
			const n = this.number(where, value, minScale, maxScale, 1);
			return [n, n, n];
		}
		const n = this.numbers(where, value, 3, minScale, maxScale);
		return n ? [n[0]!, n[1]!, n[2]!] : [1, 1, 1];
	}

	color(where: string, value: unknown): string {
		if (value === undefined) return DEFAULT_COLOR;
		if (typeof value === "string") {
			const text = value.trim().toLowerCase();
			if (/^#[0-9a-f]{6}$/.test(text)) return text;
			if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map((c) => c + c).join("")}`;
			const named = COLOR_NAMES.get(text.replace(/[\s_-]/g, ""));
			if (named) return named;
		}
		this.fail(where, `expected a colour like "#c0392b", got ${show(value)}`);
		return DEFAULT_COLOR;
	}

	name(value: unknown): string {
		if (typeof value !== "string") return "";
		// Names end up in labels and file names: one line, no control characters.
		return value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, SCENE_LIMITS.name);
	}

	path(where: string, value: unknown, least: number, minX: number): Vec2[] {
		const { points, totalPoints, coordinate } = SCENE_LIMITS;
		if (!Array.isArray(value) || value.length < least || value.length > points) {
			this.fail(where, `expected ${least} to ${points} points like [x, y], got ${show(value)}`);
			return [];
		}
		this.points += value.length;
		if (this.points > totalPoints) this.stop(where, `too many outline points in the scene (the most is ${totalPoints})`);
		const out: Vec2[] = [];
		for (const [i, point] of value.entries()) {
			const n = this.numbers(`${where}[${i}]`, point, 2, -coordinate, coordinate);
			if (!n) return [];
			if (n[0]! < minX) {
				this.fail(`${where}[${i}][0]`, `the distance from the axis cannot be below ${minX}, got ${n[0]!}`);
				return [];
			}
			out.push([n[0]!, n[1]!]);
		}
		return out;
	}

	mesh(where: string, bag: Bag): FreeShape {
		const { vertices: maxVertices, faces: maxFaces, coordinate } = SCENE_LIMITS;
		const empty: FreeShape = { shape: "mesh", vertices: [], faces: [] };
		const rawVertices = own(bag, "vertices");
		const rawFaces = own(bag, "faces");
		if (!Array.isArray(rawVertices) || rawVertices.length < 3) {
			this.fail(`${where}.vertices`, `expected at least 3 points like [x, y, z], got ${show(rawVertices)}`);
			return empty;
		}
		if (!Array.isArray(rawFaces) || rawFaces.length < 1) {
			this.fail(`${where}.faces`, `expected a list of faces like [0, 1, 2], got ${show(rawFaces)}`);
			return empty;
		}
		this.vertices += rawVertices.length;
		this.faces += rawFaces.length;
		if (this.vertices > maxVertices) this.stop(`${where}.vertices`, `too many vertices in the scene (the most is ${maxVertices})`);
		if (this.faces > maxFaces) this.stop(`${where}.faces`, `too many faces in the scene (the most is ${maxFaces})`);
		const vertices: Vec3[] = [];
		for (const [i, point] of rawVertices.entries()) {
			const n = this.numbers(`${where}.vertices[${i}]`, point, 3, -coordinate, coordinate);
			if (!n) return empty;
			vertices.push([n[0]!, n[1]!, n[2]!]);
		}
		const last = vertices.length - 1;
		const faces: Vec3[] = [];
		for (const [i, face] of rawFaces.entries()) {
			const at = `${where}.faces[${i}]`;
			if (!Array.isArray(face) || (face.length !== 3 && face.length !== 4)) {
				this.fail(at, `expected 3 or 4 vertex numbers, got ${show(face)}`);
				return empty;
			}
			const bad = face.findIndex((n) => !Number.isInteger(n) || n < 0 || n > last);
			if (bad >= 0) {
				this.fail(`${at}[${bad}]`, `expected a vertex number from 0 to ${last}, got ${show(face[bad])}`);
				return empty;
			}
			faces.push([face[0], face[1], face[2]]);
			if (face.length === 4) faces.push([face[0], face[2], face[3]]);
		}
		return { shape: "mesh", vertices, faces };
	}

	geometry(where: string, shape: string, bag: Bag): SizedShape | FreeShape {
		const { minSize, coordinate } = SCENE_LIMITS;
		switch (shape) {
			case "extrude": {
				const outline = this.path(`${where}.outline`, own(bag, "outline"), 3, -coordinate);
				const rawHoles = own(bag, "holes") ?? [];
				const holes: Vec2[][] = [];
				if (!Array.isArray(rawHoles) || rawHoles.length > SCENE_LIMITS.holes) {
					this.fail(`${where}.holes`, `expected at most ${SCENE_LIMITS.holes} outlines, got ${show(rawHoles)}`);
				} else {
					for (const [i, hole] of rawHoles.entries()) holes.push(this.path(`${where}.holes[${i}]`, hole, 3, -coordinate));
				}
				if (own(bag, "depth") === undefined) this.fail(`${where}.depth`, "missing, expected how thick the shape is");
				return { shape, outline, holes, depth: this.number(`${where}.depth`, own(bag, "depth"), minSize, coordinate, 1) };
			}
			case "lathe":
				return { shape, profile: this.path(`${where}.profile`, own(bag, "profile"), 2, 0) };
			case "mesh":
				return this.mesh(where, bag);
			case "plane":
				return { shape, size: this.planeSize(`${where}.size`, own(bag, "size")) };
			case "cylinder":
				return { shape, size: this.size(`${where}.size`, own(bag, "size")), top: this.number(`${where}.top`, own(bag, "top"), 0, 1, 1) };
			case "torus": {
				const size = this.size(`${where}.size`, own(bag, "size"));
				// The height is how thick the ring is; past half the width it would close over its own hole.
				if (size[1] > size[0] / 2) this.fail(`${where}.size`, "a torus is [width, thickness, depth]: the thickness can be at most half the width");
				return { shape, size };
			}
			default:
				return { shape: shape as "box" | "sphere" | "cone", size: this.size(`${where}.size`, own(bag, "size")) };
		}
	}

	part(where: string, value: unknown, depth: number, outer: ScaleRange): ScenePart | null {
		if (!isBag(value)) {
			this.fail(where, `expected an object, got ${show(value)}`);
			return null;
		}
		const nested = own(value, "parts");
		const rawShape = own(value, "shape") ?? (nested === undefined ? undefined : "group");
		const shape = typeof rawShape === "string" ? rawShape.trim().toLowerCase() : "";
		if (!(SHAPES as readonly string[]).includes(shape)) {
			this.fail(`${where}.shape`, `expected one of ${SHAPES.join(", ")}, got ${show(rawShape)}`);
			return null;
		}
		const place: PartPlace = {
			name: this.name(own(value, "name")),
			position: this.vec3(`${where}.position`, own(value, "position"), SCENE_LIMITS.coordinate),
			rotation: this.vec3(`${where}.rotation`, own(value, "rotation"), SCENE_LIMITS.degrees),
			scale: this.scale(`${where}.scale`, own(value, "scale")),
		};
		const inner: ScaleRange = { min: outer.min * Math.min(...place.scale), max: outer.max * Math.max(...place.scale) };
		if (inner.max > SCENE_LIMITS.totalScale || inner.min < 1 / SCENE_LIMITS.totalScale) {
			this.fail(`${where}.scale`, "the scales of the nested groups multiply to something too big or too small");
			return null;
		}
		if (shape === "group") {
			if (depth >= SCENE_LIMITS.depth) this.stop(where, `groups are nested too deep (the most is ${SCENE_LIMITS.depth})`);
			return { ...place, kind: "group", parts: this.list(`${where}.parts`, nested, depth + 1, inner) };
		}
		const geometry = this.geometry(where, shape, value);
		const look: PartLook = {
			color: this.color(`${where}.color`, own(value, "color") ?? own(value, "colour")),
			metalness: this.number(`${where}.metalness`, own(value, "metalness"), 0, 1, 0),
			roughness: this.number(`${where}.roughness`, own(value, "roughness"), 0, 1, 0.6),
			opacity: this.number(`${where}.opacity`, own(value, "opacity"), 0, 1, 1),
		};
		return { ...place, kind: "solid", look, geometry };
	}

	list(where: string, value: unknown, depth: number, outer: ScaleRange): ScenePart[] {
		if (!Array.isArray(value) || value.length === 0) {
			this.fail(where, `expected a list with at least one part, got ${show(value)}`);
			return [];
		}
		this.parts += value.length;
		if (this.parts > SCENE_LIMITS.parts) this.stop(where, `too many parts in the scene (the most is ${SCENE_LIMITS.parts})`);
		const parts: ScenePart[] = [];
		for (const [i, item] of value.entries()) {
			const part = this.part(`${where}[${i}]`, item, depth, outer);
			if (part) parts.push(part);
		}
		return parts;
	}
}

export function parseScene(text: string): SceneResult {
	if (text.length > SCENE_LIMITS.chars) {
		return { ok: false, errors: [`scene: too long, ${text.length} characters (the most is ${SCENE_LIMITS.chars})`] };
	}
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch (error) {
		const detail = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 160);
		return { ok: false, errors: [`scene: not valid JSON. ${detail}. Comments, trailing commas, NaN and sums like 1/2 are not allowed`] };
	}
	if (!isBag(json)) return { ok: false, errors: [`scene: expected an object like {"parts": [...]}, got ${show(json)}`] };

	const checker = new Checker();
	try {
		const parts = checker.list("parts", own(json, "parts"), 0, { min: 1, max: 1 });
		if (checker.errors.length === 0) return { ok: true, scene: { name: checker.name(own(json, "name")), parts, partCount: checker.parts } };
	} catch (error) {
		if (!(error instanceof Enough)) throw error;
	}
	return { ok: false, errors: checker.errors };
}
