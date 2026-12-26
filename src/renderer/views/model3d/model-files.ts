import { imageSize } from "./image-size.ts";

/**
 * Checks a 3D file before three.js reads it. The file is untrusted: it may
 * come from the web or from an AI. Nothing here (and nothing after it) may
 * follow a reference out of the file, and a small file must not be able to
 * ask for gigabytes of memory.
 *
 * glTF is repacked: whatever comes in, .glb or .gltf with embedded data, one
 * plain .glb comes out with its buffers inside. three's own loader would
 * fetch() embedded data, which the app's CSP blocks on purpose.
 *
 * No three.js here, so it is tested without a GPU. mesh-readers.ts does the
 * same job for .stl and .obj.
 */

export type ModelFormat = "glb" | "gltf" | "stl" | "obj";

export const MODEL_LIMITS = {
	/** Triangles on screen, a mesh used twice counting twice. */
	triangles: 2_000_000,
	/** Numbers of all accessors together (a count can be written without any data behind it). */
	elements: 12_000_000,
	nodes: 20_000,
	images: 64,
	/** Pixels of all pictures together, once unpacked. */
	pixels: 67_108_864,
	/** Separate pieces to draw: triangles, lines or points of one material. */
	meshes: 5000,
	/** Bones of all skinned nodes together. */
	joints: 100_000,
	/** three copies the bytes of every buffer view; in a normal file they do not overlap. */
	viewBytes: 128 * 1024 * 1024,
} as const;

/** What went wrong with a file, in words for the user. */
export class ModelError extends Error {}

const EXTENSIONS: readonly ModelFormat[] = ["glb", "gltf", "stl", "obj"];

export function modelFormatForPath(path: string): ModelFormat | null {
	const lower = path.toLowerCase();
	return EXTENSIONS.find((ext) => lower.endsWith(`.${ext}`)) ?? null;
}

const OUTSIDE = "This model points to another file or a web address. TeezOS only opens models with everything inside one file. Export it as .glb and try again.";
const DAMAGED = "This file is damaged or is not a 3D model.";

export const damaged = (): ModelError => new ModelError(DAMAGED);
export const tooBig = (): ModelError => new ModelError(`This model is too big for Canvas. The most is ${MODEL_LIMITS.triangles.toLocaleString("en")} triangles.`);
const tooManyParts = (): ModelError => new ModelError(`This model has too many parts. The most is ${MODEL_LIMITS.meshes.toLocaleString("en")}.`);

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag => typeof value === "object" && value !== null && !Array.isArray(value);
const own = (bag: unknown, key: string): unknown => (isBag(bag) && Object.hasOwn(bag, key) ? bag[key] : undefined);

const whole = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** A list of objects from the file; missing is an empty one. */
function listOf(json: Bag, key: string): Bag[] {
	const value = own(json, key);
	if (value === undefined) return [];
	if (!Array.isArray(value) || !value.every(isBag)) throw damaged();
	return value;
}

/** Numbers the file does not have to give. Anything but a whole number from 0 up is damage. */
function count(bag: Bag, key: string, fallback?: number): number {
	const value = own(bag, key) ?? fallback;
	if (!whole(value)) throw damaged();
	return value;
}

function splitGlb(bytes: Uint8Array): { readonly text: string; readonly bin: Uint8Array | null } {
	if (bytes.byteLength < 20) throw damaged();
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0, true) !== GLB_MAGIC) throw damaged();
	if (view.getUint32(4, true) !== 2) throw new ModelError("This is an old glTF 1.0 file. Export it again as glTF 2.0 (.glb).");
	const end = view.getUint32(8, true);
	if (end > bytes.byteLength) throw new ModelError("This file is cut short: part of the model is missing.");
	let text: string | null = null;
	let bin: Uint8Array | null = null;
	for (let at = 12; at + 8 <= end; ) {
		const length = view.getUint32(at, true);
		const type = view.getUint32(at + 4, true);
		const start = at + 8;
		if (start + length > end) throw damaged();
		const chunk = bytes.subarray(start, start + length);
		if (type === CHUNK_JSON) text ??= new TextDecoder().decode(chunk);
		else if (type === CHUNK_BIN) bin ??= chunk;
		at = start + length;
	}
	if (text === null) throw damaged();
	return { text, bin };
}

function decodeDataUri(uri: string): Uint8Array {
	const match = /^data:[\w.+/-]*(?:;[\w=.-]+)*;base64,/i.exec(uri);
	if (!match) throw damaged();
	let text: string;
	try {
		text = atob(uri.slice(match[0].length));
	} catch {
		throw damaged();
	}
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
	return bytes;
}

/**
 * The only addresses a glTF may hold are embedded buffers and pictures.
 * Looks at every object, extensions included, and drops the free-form
 * `extras`. A stack rather than recursion: the nesting is the file's choice.
 */
function refuseOutsideReferences(json: Bag): void {
	const allowed = new Set<unknown>([...listOf(json, "buffers"), ...listOf(json, "images")]);
	const stack: unknown[] = [json];
	while (stack.length > 0) {
		const value = stack.pop();
		if (Array.isArray(value)) {
			for (const item of value) if (typeof item === "object" && item !== null) stack.push(item);
			continue;
		}
		if (!isBag(value)) continue;
		delete value["extras"];
		const uri = own(value, "uri");
		if (uri !== undefined && !(allowed.has(value) && typeof uri === "string" && /^data:/i.test(uri))) throw new ModelError(OUTSIDE);
		for (const key of Object.keys(value)) {
			const item = value[key];
			if (typeof item === "object" && item !== null) stack.push(item);
		}
	}
}

const COMPONENTS: ReadonlyMap<unknown, number> = new Map([
	["SCALAR", 1],
	["VEC2", 2],
	["VEC3", 3],
	["VEC4", 4],
	["MAT2", 4],
	["MAT3", 9],
	["MAT4", 16],
]);

/** Counts before anything is allocated: an accessor can claim a billion points in twenty bytes. */
function checkSizes(json: Bag): void {
	const accessors = listOf(json, "accessors");
	let elements = 0;
	for (const accessor of accessors) {
		const items = COMPONENTS.get(own(accessor, "type"));
		if (!items) throw damaged();
		const length = count(accessor, "count");
		const sparse = own(accessor, "sparse");
		if (sparse !== undefined && (!isBag(sparse) || count(sparse, "count") > length)) throw damaged();
		elements += length * items;
		if (elements > MODEL_LIMITS.elements) throw tooBig();
	}

	// How many pieces each mesh is made of, and how many corners they draw.
	const meshes = listOf(json, "meshes").map((mesh) => {
		// The model is shown at rest: morph targets only cost memory.
		delete mesh["weights"];
		const primitives = listOf(mesh, "primitives");
		if (primitives.length > MODEL_LIMITS.meshes) throw tooManyParts();
		let corners = 0;
		for (const primitive of primitives) {
			delete primitive["targets"];
			const index = own(primitive, "indices") ?? own(own(primitive, "attributes"), "POSITION");
			if (index === undefined) continue;
			const accessor = whole(index) ? accessors[index] : undefined;
			if (!accessor) throw damaged();
			const points = count(accessor, "count");
			const mode = own(primitive, "mode");
			// Strips and fans: every point after the second is a triangle of its own.
			corners += mode === 5 || mode === 6 ? Math.max(0, points - 2) * 3 : points;
		}
		return { pieces: primitives.length, corners };
	});
	const joints = listOf(json, "skins").map((skin) => {
		const list = own(skin, "joints");
		return Array.isArray(list) ? list.length : 0;
	});

	const nodes = listOf(json, "nodes");
	if (nodes.length > MODEL_LIMITS.nodes) throw new ModelError(`This model has too many parts. The most is ${MODEL_LIMITS.nodes.toLocaleString("en")}.`);
	const parent = new Array<number>(nodes.length).fill(-1);
	let corners = 0;
	let pieces = 0;
	let bones = 0;
	for (const [i, node] of nodes.entries()) {
		delete node["weights"]; // of the morph targets dropped above
		if (own(own(node, "extensions"), "EXT_mesh_gpu_instancing") !== undefined) throw new ModelError("This model uses instancing, which Canvas cannot open. Export it without that option.");
		const mesh = own(node, "mesh");
		if (mesh !== undefined) {
			const size = whole(mesh) ? meshes[mesh] : undefined;
			if (size === undefined) throw damaged();
			corners += size.corners;
			pieces += size.pieces;
			if (corners > MODEL_LIMITS.triangles * 3) throw tooBig();
			if (pieces > MODEL_LIMITS.meshes) throw tooManyParts();
		}
		const skin = own(node, "skin");
		if (skin !== undefined) {
			bones += (whole(skin) ? joints[skin] : undefined) ?? 0;
			if (bones > MODEL_LIMITS.joints) throw tooManyParts();
		}
		const children = own(node, "children") ?? [];
		if (!Array.isArray(children)) throw damaged();
		for (const child of children) {
			// One parent each, as the format says: a shared child could multiply without end.
			if (!whole(child) || child >= nodes.length || parent[child] !== -1) throw damaged();
			parent[child] = i;
		}
	}
	// With one parent each, a loop is a chain upwards that never reaches a root.
	const rooted = new Uint8Array(nodes.length);
	for (let i = 0; i < nodes.length; i++) {
		const trail: number[] = [];
		const seen = new Set<number>();
		for (let at = i; at !== -1 && !rooted[at]; at = parent[at]!) {
			if (seen.has(at)) throw damaged();
			seen.add(at);
			trail.push(at);
		}
		for (const at of trail) rooted[at] = 1;
	}
}

/**
 * Reads how big each picture is from its header, before anything unpacks it.
 * Each image counts, also when several share the same bytes: each is
 * unpacked on its own. An image used with a second sampler goes to the
 * graphics card a second time.
 */
function checkPictures(json: Bag, viewBytes: (index: number) => Uint8Array): void {
	const images = listOf(json, "images");
	if (images.length > MODEL_LIMITS.images) throw new ModelError(`This model has too many pictures in it. The most is ${MODEL_LIMITS.images}.`);
	const pixels = images.map((image) => {
		const uri = own(image, "uri");
		const mime = typeof uri === "string" ? /^data:([^;,]*)/i.exec(uri)?.[1] : own(image, "mimeType");
		if (typeof mime !== "string" || !IMAGE_MIME.has(mime.toLowerCase())) throw new ModelError("This model holds a picture type Canvas does not open. PNG, JPEG and WebP work.");
		const size = imageSize(typeof uri === "string" ? decodeDataUri(uri) : viewBytes(count(image, "bufferView")));
		if (!size) throw new ModelError("This model holds a damaged picture, or one that is not PNG, JPEG or WebP.");
		return size.width * size.height;
	});
	const uses = new Set(images.map((_, i) => `${i}/`));
	const seen = new Set<unknown>();
	for (const texture of listOf(json, "textures")) {
		const extensions = own(texture, "extensions");
		const sources = [own(texture, "source"), ...(isBag(extensions) ? Object.values(extensions).map((extension) => own(extension, "source")) : [])];
		for (const source of sources) {
			if (source === undefined) continue;
			if (!whole(source) || source >= images.length) throw damaged();
			// The first use is the image itself, counted already.
			if (seen.has(source)) uses.add(`${source}/${String(own(texture, "sampler"))}`);
			else {
				seen.add(source);
				uses.delete(`${source}/`);
				uses.add(`${source}/${String(own(texture, "sampler"))}`);
			}
		}
	}
	let total = 0;
	for (const use of uses) total += pixels[Number.parseInt(use, 10)]!;
	if (total > MODEL_LIMITS.pixels) throw new ModelError("The pictures in this model are too big for Canvas.");
}

/** Everything three's loader gets from a glTF: checked, self-contained, one buffer. */
export function prepareGltf(bytes: Uint8Array, format: "glb" | "gltf"): ArrayBuffer {
	const { text, bin } = format === "glb" ? splitGlb(bytes) : { text: new TextDecoder().decode(bytes), bin: null };
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw damaged();
	}
	if (!isBag(json)) throw damaged();
	const version = own(own(json, "asset"), "version");
	if (typeof version !== "string" || !/^2(\.\d+)?$/.test(version)) throw new ModelError("Canvas opens glTF 2.0 files, and this one does not say it is.");

	refuseOutsideReferences(json);

	const required = own(json, "extensionsRequired") ?? [];
	if (!Array.isArray(required)) throw damaged();
	// Draco without a decoder makes three give up even when the file offers a plain copy as well.
	const used = own(json, "extensionsUsed") ?? [];
	if (required.some((name) => /draco|meshopt|basisu/i.test(String(name))) || (Array.isArray(used) && used.includes("KHR_draco_mesh_compression"))) {
		throw new ModelError("This model is compressed (Draco, Meshopt or KTX2), which Canvas cannot open yet. Export it without compression.");
	}

	checkSizes(json);

	// All buffers into one, each starting on a multiple of 4 as the format asks.
	const buffers = listOf(json, "buffers").map((buffer, i) => {
		const uri = own(buffer, "uri");
		const data = typeof uri === "string" ? decodeDataUri(uri) : i === 0 ? bin : null;
		if (!data) throw new ModelError(OUTSIDE);
		if (count(buffer, "byteLength") > data.byteLength) throw new ModelError("This file is cut short: part of the model is missing.");
		return data;
	});
	const starts: number[] = [];
	let total = 0;
	for (const buffer of buffers) {
		starts.push(total);
		total += Math.ceil(buffer.byteLength / 4) * 4;
	}
	let copied = 0;
	const views = listOf(json, "bufferViews").map((view) => {
		const index = count(view, "buffer");
		const buffer = buffers[index];
		const offset = count(view, "byteOffset", 0);
		const length = count(view, "byteLength");
		if (!buffer || offset + length > buffer.byteLength) throw damaged();
		copied += length;
		if (copied > MODEL_LIMITS.viewBytes) throw tooBig();
		view["buffer"] = 0;
		view["byteOffset"] = starts[index]! + offset;
		return buffer.subarray(offset, offset + length);
	});
	checkPictures(json, (index) => {
		const view = views[index];
		if (!view) throw damaged();
		return view;
	});
	if (total > 0) json["buffers"] = [{ byteLength: total }];
	else delete json["buffers"];

	// The viewer shows the model at rest.
	delete json["animations"];

	return packGlb(json, buffers, starts, total);
}

function packGlb(json: Bag, buffers: readonly Uint8Array[], starts: readonly number[], total: number): ArrayBuffer {
	const text = new TextEncoder().encode(JSON.stringify(json));
	const textSize = Math.ceil(text.byteLength / 4) * 4;
	const size = 12 + 8 + textSize + (total > 0 ? 8 + total : 0);
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	view.setUint32(0, GLB_MAGIC, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, size, true);
	view.setUint32(12, textSize, true);
	view.setUint32(16, CHUNK_JSON, true);
	out.fill(0x20, 20, 20 + textSize);
	out.set(text, 20);
	if (total > 0) {
		const at = 20 + textSize;
		view.setUint32(at, total, true);
		view.setUint32(at + 4, CHUNK_BIN, true);
		for (const [i, buffer] of buffers.entries()) out.set(buffer, at + 8 + starts[i]!);
	}
	return out.buffer;
}
