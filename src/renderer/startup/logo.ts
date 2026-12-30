import { BufferAttribute, BufferGeometry, Color, ExtrudeGeometry, Shape, SRGBColorSpace, Vector2, Vector3 } from "three";
import { LOGO_FACETS, LOGO_OUTLINE, LOGO_SILHOUETTES, LOGO_SIZE } from "./logo-data.ts";

/**
 * The official logo as real geometry, so it is sharp at any size and light
 * can travel over its bevels. 100 artwork pixels are one unit, y is up, the
 * artwork's centre is the origin: the whole logo is about 9 wide, 9.5 tall.
 */

const UNIT = 100;
const at = ([x, y, z = 0]: readonly number[]): Vector3 => new Vector3((x! - LOGO_SIZE / 2) / UNIT, (LOGO_SIZE / 2 - y!) / UNIT, z / UNIT);

/** The separate pieces: 0 and 1 the frame, 2 the T, then the seven pixels. */
export const LOGO_PIECES = LOGO_SILHOUETTES.length;

/** How deep the pieces are, in units; their backs are at -LOGO_DEPTH. */
export const LOGO_DEPTH = 0.9;

type Point = readonly [number, number];

function inside(points: readonly Point[], x: number, y: number): boolean {
	let result = false;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [ax, ay] = points[i]!;
		const [bx, by] = points[j]!;
		if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) result = !result;
	}
	return result;
}

const mean = (points: readonly (readonly number[])[], axis: number): number => points.reduce((sum, p) => sum + p[axis]!, 0) / points.length;

function pieceOf(points: readonly (readonly number[])[]): number {
	const found = LOGO_SILHOUETTES.findIndex((s) => inside(s.points, mean(points, 0), mean(points, 1)));
	return Math.max(0, found);
}

/**
 * The coloured faces. Attributes: `position`, `normal` (flat, one per face),
 * `color` (the artwork's own, linear) and `piece` (0 to LOGO_PIECES - 1).
 * Shown unlit and square on, it is the official artwork.
 */
export function logoFaces(): BufferGeometry {
	const position: number[] = [];
	const normal: number[] = [];
	const color: number[] = [];
	const piece: number[] = [];
	const paint = new Color();
	for (const facet of LOGO_FACETS) {
		const corners = facet.points.map(at);
		// Newell's method: right for corners that are not quite in one plane.
		const n = new Vector3();
		corners.forEach((a, i) => {
			const b = corners[(i + 1) % corners.length]!;
			n.x += (a.y - b.y) * (a.z + b.z);
			n.y += (a.z - b.z) * (a.x + b.x);
			n.z += (a.x - b.x) * (a.y + b.y);
		});
		n.normalize();
		const turn = n.z < 0;
		if (turn) n.negate();
		const id = pieceOf(facet.points);
		// Every face is convex, or close enough for a fan from its first corner.
		for (let i = 1; i < corners.length - 1; i++) {
			for (const k of turn ? [0, i + 1, i] : [0, i, i + 1]) {
				const p = corners[k]!;
				const [r, g, b] = facet.colors[k]!;
				paint.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
				position.push(p.x, p.y, p.z);
				normal.push(n.x, n.y, n.z);
				color.push(paint.r, paint.g, paint.b);
				piece.push(id);
			}
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
	geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
	geometry.setAttribute("color", new BufferAttribute(new Float32Array(color), 3));
	geometry.setAttribute("piece", new BufferAttribute(new Float32Array(piece), 1));
	return geometry;
}

/** The outline of one piece moved outwards, round at its outer corners. */
export function outlineOf(points: readonly Point[], width: number): Vector2[] {
	const corners = points.map((p) => at(p));
	const area = corners.reduce((sum, a, i) => {
		const b = corners[(i + 1) % corners.length]!;
		return sum + a.x * b.y - b.x * a.y;
	}, 0);
	if (area < 0) corners.reverse();
	const d = width / UNIT;
	const out: Vector2[] = [];
	corners.forEach((p, i) => {
		const before = corners[(i + corners.length - 1) % corners.length]!;
		const after = corners[(i + 1) % corners.length]!;
		const a = new Vector2(p.x - before.x, p.y - before.y).normalize();
		const b = new Vector2(after.x - p.x, after.y - p.y).normalize();
		const na = new Vector2(a.y, -a.x);
		const nb = new Vector2(b.y, -b.x);
		if (a.x * b.y - a.y * b.x > 0) {
			const from = Math.atan2(na.y, na.x);
			let turn = Math.atan2(nb.y, nb.x) - from;
			if (turn < 0) turn += Math.PI * 2;
			const steps = Math.max(2, Math.ceil(turn / 0.16));
			for (let s = 0; s <= steps; s++) {
				const angle = from + (turn * s) / steps;
				out.push(new Vector2(p.x + Math.cos(angle) * d, p.y + Math.sin(angle) * d));
			}
		} else {
			const bisector = na.clone().add(nb).normalize();
			out.push(new Vector2(p.x, p.y).addScaledVector(bisector, d / Math.max(0.2, bisector.dot(na))));
		}
	});
	return out;
}

/**
 * The dark body behind the faces: every piece's outline, LOGO_DEPTH deep, its
 * front just under the faces. Attributes: `position`, `normal`, `piece`.
 */
export function logoBody(): BufferGeometry {
	const position: number[] = [];
	const normal: number[] = [];
	const piece: number[] = [];
	LOGO_SILHOUETTES.forEach((silhouette, id) => {
		const shape = new Shape(outlineOf(silhouette.points, LOGO_OUTLINE.width));
		const extruded = new ExtrudeGeometry(shape, { depth: LOGO_DEPTH - 0.01, bevelEnabled: false });
		const flat = extruded.index ? extruded.toNonIndexed() : extruded;
		const p = flat.getAttribute("position");
		const n = flat.getAttribute("normal");
		for (let i = 0; i < p.count; i++) {
			position.push(p.getX(i), p.getY(i), p.getZ(i) - LOGO_DEPTH);
			normal.push(n.getX(i), n.getY(i), n.getZ(i));
			piece.push(id);
		}
		if (flat !== extruded) flat.dispose();
		extruded.dispose();
	});
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
	geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
	geometry.setAttribute("piece", new BufferAttribute(new Float32Array(piece), 1));
	return geometry;
}
