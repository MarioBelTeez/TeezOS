import { MODEL_LIMITS, ModelError, damaged, tooBig } from "./model-files.ts";

/**
 * Our own readers for .stl and .obj, in place of three's. Theirs trust the
 * file: a triangle count in a tiny STL is allocated as it stands, an ASCII
 * STL without an end is searched again and again, and an OBJ can ask for
 * millions of separate objects. These read the file once, stop at the limit
 * and make a single mesh. No three.js here.
 */

/** Three corners a triangle, not shared. `normals` is null when the file has none worth keeping. */
export type RawMesh = { readonly positions: Float32Array; readonly normals: Float32Array | null };

const MAX_CORNERS = MODEL_LIMITS.triangles * 3;
/** Corners of one flat face. Real files stay in the hundreds. */
const MAX_FACE_CORNERS = 10_000;
/** Characters of a line with a face on it: room for that many corners. */
const MAX_FACE_LINE = MAX_FACE_CORNERS * 40;

const notNumbers = (): ModelError => new ModelError("This file is damaged: some of its points are not numbers.");

/** A Float32Array that grows. */
class Floats {
	#data = new Float32Array(3 * 4096);
	length = 0;

	push3(x: number, y: number, z: number): void {
		if (this.length + 3 > this.#data.length) {
			const bigger = new Float32Array(this.#data.length * 2);
			bigger.set(this.#data);
			this.#data = bigger;
		}
		this.#data[this.length] = x;
		this.#data[this.length + 1] = y;
		this.#data[this.length + 2] = z;
		this.length += 3;
	}

	at(i: number): number {
		return this.#data[i]!;
	}

	done(): Float32Array {
		return this.#data.slice(0, this.length);
	}
}

const HEADER = 84;
const TRIANGLE = 50;

export function readStl(bytes: Uint8Array): RawMesh {
	const triangles = bytes.byteLength >= HEADER ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) : 0;
	const needed = HEADER + triangles * TRIANGLE;
	// The size settles it: some binary files start with the word "solid" too.
	if (bytes.byteLength >= HEADER && needed === bytes.byteLength) return readBinaryStl(bytes, triangles);
	const start = bytes.subarray(0, 512);
	if (!start.includes(0) && /^\uFEFF?\s*solid\b/i.test(new TextDecoder().decode(start))) return readTextStl(bytes);
	// Some programs add a few bytes at the end.
	if (triangles > 0 && needed < bytes.byteLength) return readBinaryStl(bytes, triangles);
	throw damaged();
}

function readBinaryStl(bytes: Uint8Array, triangles: number): RawMesh {
	if (triangles === 0) throw new ModelError("This model is empty.");
	if (triangles > MODEL_LIMITS.triangles) throw tooBig();
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const positions = new Float32Array(triangles * 9);
	for (let i = 0; i < triangles; i++) {
		// 12 bytes of normal first; ours are computed from the points, which are never wrong.
		const start = HEADER + i * TRIANGLE + 12;
		for (let k = 0; k < 9; k++) {
			const value = view.getFloat32(start + k * 4, true);
			if (!Number.isFinite(value)) throw notNumbers();
			positions[i * 9 + k] = value;
		}
	}
	return { positions, normals: null };
}

function readTextStl(bytes: Uint8Array): RawMesh {
	const points = new Floats();
	// Spaces and words cannot match each other's part, so this never goes back over the text.
	const vertex = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
	const text = new TextDecoder().decode(bytes);
	for (let match = vertex.exec(text); match; match = vertex.exec(text)) {
		const [x, y, z] = [Number(match[1]), Number(match[2]), Number(match[3])];
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw notNumbers();
		points.push3(x, y, z);
		if (points.length > MAX_CORNERS * 3) throw tooBig();
	}
	if (points.length === 0 || points.length % 9 !== 0) throw damaged();
	return { positions: points.done(), normals: null };
}

/**
 * Points, faces and normals. The rest (names, groups, lines, loose points,
 * curves) is skipped: Canvas shows an .obj as one shape in one colour.
 *
 * An .obj cannot hold its colours: it names a separate .mtl file. That file is
 * never looked for; the user is told instead.
 */
export function readObj(bytes: Uint8Array): RawMesh & { readonly notice: string | null } {
	let text = new TextDecoder().decode(bytes);
	if (text.includes("\0")) throw damaged();
	if (text.includes("\\\n") || text.includes("\\\r\n")) text = text.replace(/\\\r?\n/g, " ");

	const points = new Floats();
	const directions = new Floats();
	const positions = new Floats();
	const normals = new Floats();
	let anyNormal = false;
	let material: string | null = null;

	const corners: number[] = [];
	const cornerNormals: number[] = [];

	/** Counted from 1, or from the end when negative. */
	const find = (word: string, count: number): number => {
		const n = Number.parseInt(word, 10);
		const index = n < 0 ? count + n : n - 1;
		if (!(index >= 0 && index < count)) throw damaged();
		return index * 3;
	};

	const face = (words: readonly string[]): void => {
		corners.length = 0;
		cornerNormals.length = 0;
		for (const word of words) {
			const first = word.indexOf("/");
			const last = word.lastIndexOf("/");
			corners.push(find(word, points.length / 3));
			cornerNormals.push(last > first && last < word.length - 1 ? find(word.slice(last + 1), directions.length / 3) : -1);
		}
		if (positions.length / 3 + (corners.length - 2) * 3 > MAX_CORNERS) throw tooBig();
		for (let i = 1; i + 1 < corners.length; i++) {
			const at = [0, i, i + 1] as const;
			const [a, b, c] = [corners[0]!, corners[i]!, corners[i + 1]!];
			const [ax, ay, az] = [points.at(a), points.at(a + 1), points.at(a + 2)];
			const [ux, uy, uz] = [points.at(b) - ax, points.at(b + 1) - ay, points.at(b + 2) - az];
			const [vx, vy, vz] = [points.at(c) - ax, points.at(c + 1) - ay, points.at(c + 2) - az];
			const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
			const size = Math.hypot(nx, ny, nz) || 1;
			for (const k of at) {
				const p = corners[k]!;
				const [x, y, z] = [points.at(p), points.at(p + 1), points.at(p + 2)];
				if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw notNumbers();
				positions.push3(x, y, z);
				const n = cornerNormals[k]!;
				if (n >= 0 && Number.isFinite(directions.at(n) + directions.at(n + 1) + directions.at(n + 2))) {
					anyNormal = true;
					normals.push3(directions.at(n), directions.at(n + 1), directions.at(n + 2));
				} else normals.push3(nx / size, ny / size, nz / size);
			}
		}
	};

	for (let start = 0; start < text.length; ) {
		const newline = text.indexOf("\n", start);
		const end = newline < 0 ? text.length : newline;
		const from = start;
		start = end + 1;
		if (end === from) continue;
		// Long lines are only cut to look at the first word; a comment may be any length.
		const head = text.slice(from, Math.min(end, from + 400)).trimStart();
		const kind = /^[a-z]+/i.exec(head)?.[0];
		if (kind === "v" || kind === "vn") {
			const words = head.split(/\s+/, 4);
			(kind === "v" ? points : directions).push3(Number.parseFloat(words[1] ?? ""), Number.parseFloat(words[2] ?? ""), Number.parseFloat(words[3] ?? ""));
		} else if (kind === "f") {
			if (end - from > MAX_FACE_LINE) throw new ModelError("This model has a face with too many corners for Canvas.");
			const words = text.slice(from, end).trim().split(/\s+/).slice(1);
			if (words.length > MAX_FACE_CORNERS) throw new ModelError("This model has a face with too many corners for Canvas.");
			if (words.length >= 3) face(words);
		} else if (kind === "mtllib") material ??= head.slice(6).trim();
	}

	if (points.length === 0) throw damaged();
	if (positions.length === 0) throw new ModelError("This model has no surfaces to show.");
	return {
		positions: positions.done(),
		normals: anyNormal ? normals.done() : null,
		notice: material ? `The colours of this model are in another file (${material.slice(0, 60)}). TeezOS does not open files a model points to, so it is shown in one colour.` : null,
	};
}
