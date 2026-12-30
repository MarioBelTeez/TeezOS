import { BufferAttribute, BufferGeometry, Euler, ShapeUtils, Vector2, type Matrix4 } from "three";
import { LOGO_OUTLINE, LOGO_SILHOUETTES } from "../../logo-data.ts";
import { LOGO_DEPTH, LOGO_PIECES, logoFaces, outlineOf } from "../../logo.ts";
import { smooth } from "../../timeline.ts";
import { tremor } from "./motion.ts";

const CUT = 0.075;
const FRONT = -0.01;
const BACK = -LOGO_DEPTH;
const SMOKE = -1;
const CLEAR = 0;

// Clusters, with an open sight line through the middle. The section is
// extruded vertically. Negative roughness marks the two smoked mouldings.
// x, y, z, width, depth, height, pitch, yaw, roll, roughness, triangular
export const companions = [
	[-8.65, 1.5, 29, 3.4, 2.6, 13, 0.08, -0.46, -0.21, SMOKE, false],
	[-7.45, 2.6, 27, 0.36, 2, 12, 0.14, -0.6, -0.24, 0.65, false],
	[8.6, 1.9, 21, 2.7, 3.2, 10.7, 0.19, 0.67, 0.26, 0.73, true],
	[12.7, 0.6, 18.2, 4.1, 0.64, 13.2, -0.13, 0.74, 0.25, 0.46, false],
	[-14.3, -2.3, 8, 2.1, 1.7, 7, 0.1, -0.44, -0.28, 0.34, true],
	[-18.2, 1, -5, 4.3, 3.1, 13, -0.18, 0.85, 0.15, 0.61, true],
	[-16.5, 0.5, -8, 3.6, 0.44, 12.8, -0.11, 0.42, 0.14, CLEAR, false],
	[-22.7, -1, -14, 3.3, 4.4, 9.8, 0.18, -0.54, -0.21, 0.45, false],
	[-8.7, -3.1, -11, 3.4, 3.4, 3.4, -0.28, 0.61, 0.1, SMOKE, false],
	[-7.6, 3.1, -19, 2.9, 3.6, 16.7, 0.13, -0.31, -0.27, 0.6, true],
	[-3.6, 4.3, -22, 1.45, 0.49, 17, 0.21, -0.44, -0.26, 0.28, false],
	[3.8, -3.5, -13, 2.8, 2.8, 2.8, -0.16, 0.62, -0.19, 0.56, false],
	[7.1, -2.4, -18, 0.53, 2.4, 7.6, 0.19, -0.5, 0.19, 0.3, false],
	[17.3, 1.6, -5.6, 4.7, 3.5, 14, -0.11, -0.62, 0.24, 0.53, true],
	[19.4, 3.3, -9.5, 0.61, 3.4, 16, 0.15, 0.35, 0.24, 0.29, false],
	[22.6, -1.3, -16.2, 4.2, 2.7, 8.8, 0.25, 0.65, 0.23, 0.69, false],
	[29, 3.1, -20, 3.6, 3.1, 17.6, -0.18, 0.62, -0.08, 0.4, true],
] as const;

const orientation = new Euler();
export const departure = (i: number, t: number): number => smooth(t, 1.68 + i * 0.061, 3.45 + i * 0.059);

export function companionAt(out: Matrix4, i: number, t: number): void {
	const [x, y, z, , , , pitch, yaw, roll] = companions[i]!;
	const away = departure(i, t), side = Math.sign(x);
	const drift = 0.14 * Math.sin(0.92 * t + i);
	const shake = tremor(x, z, t);
	orientation.set(pitch + drift * 0.44 - Math.PI / 2, yaw + drift + side * away * 0.52,
		roll + drift * 0.52 - side * away * 0.36, "ZYX");
	out.makeRotationFromEuler(orientation);
	out.setPosition(x + side * away * (16 + i % 4) + shake, y + drift + away * 1.25 + shake, z - 19 * away);
}

// The artwork's faces, and behind them a body with the outline of logoBody().
// A displacement cuts back both caps and shortens the side walls, exposing two
// polished strips per edge. At zero the strips collapse and the logo is exact.
export function glassGeometry(): { geometry: BufferGeometry; artworkCount: number } {
	const position: number[] = [], normal: number[] = [], cut: number[] = [], paint: number[] = [], piece: number[] = [];
	function vertex(id: number, x: number, y: number, z: number, nx: number, ny: number, nz: number,
		dx = 0, dy = 0, dz = 0, rim = 0, r = -1, g = -1, b = -1): void {
		position.push(x, y, z);
		normal.push(nx, ny, nz);
		cut.push(dx, dy, dz, rim);
		paint.push(r, g, b);
		piece.push(id);
	}

	const faces = logoFaces(), face = faces.attributes;
	for (let j = 0; j < face.position!.count; j++) {
		const p = face.position!, n = face.normal!, c = face.color!;
		vertex(face.piece!.getX(j), p.getX(j), p.getY(j), p.getZ(j), n.getX(j), n.getY(j), n.getZ(j),
			0, 0, 0, 0, c.getX(j), c.getY(j), c.getZ(j));
	}

	function strip(id: number, a: Vector2, b: Vector2, da: Vector2, db: Vector2, z: number, sign: number, width: number): void {
		const n = new Vector2(b.y - a.y, a.x - b.x).normalize();
		// Top strip runs from the wall to the cap, bottom in reverse.
		for (const k of sign > 0 ? [0, 1, 2, 2, 1, 3] : [0, 2, 1, 2, 3, 1]) {
			const p = k % 2 ? b : a, d = k % 2 ? db : da;
			const slope = k < 2 ? 0.32 : 2.6;
			vertex(id, p.x, p.y, z, n.x, n.y, sign * slope,
				k < 2 ? 0 : d.x, k < 2 ? 0 : d.y, k < 2 ? -sign * width : 0, 1);
		}
	}

	LOGO_SILHOUETTES.forEach(({ points }, id) => {
		const contour = outlineOf(points, LOGO_OUTLINE.width);
		const inset = contour.map((v, j) => {
			const a = contour[(j + contour.length - 1) % contour.length]!, b = contour[(j + 1) % contour.length]!;
			const into = new Vector2(a.y - v.y, v.x - a.x).normalize(), out = new Vector2(v.y - b.y, b.x - v.x).normalize();
			const d = into.add(out).normalize();
			return d.multiplyScalar(CUT / Math.max(0.5, d.dot(out)));
		});
		contour.forEach((a, j) => {
			const k = (j + 1) % contour.length, b = contour[k]!, da = inset[j]!, db = inset[k]!;
			const side = new Vector2(b.y - a.y, a.x - b.x).normalize();
			for (const index of [0, 1, 2, 2, 1, 3]) {
				const v = index % 2 ? b : a, back = index < 2;
				vertex(id, v.x, v.y, back ? BACK : FRONT, side.x, side.y, 0, 0, 0, back ? CUT : -CUT);
			}
			strip(id, a, b, da, db, FRONT, 1, CUT);
			strip(id, a, b, da, db, BACK, -1, CUT);
		});
		for (const triangle of ShapeUtils.triangulateShape(contour, [])) {
			for (const sign of [1, -1]) for (const j of sign > 0 ? triangle : [...triangle].reverse()) {
				const v = contour[j]!, d = inset[j]!;
				vertex(id, v.x, v.y, sign > 0 ? FRONT : BACK, 0, 0, sign, d.x, d.y);
			}
		}
	});
	faces.dispose();
	const artworkCount = piece.length;

	companions.forEach(([, , , w, d, h, , , , , prism], i) => {
		const id = LOGO_PIECES + i;
		const ring = prism ? [new Vector2(-w / 2, -d / 3), new Vector2(w / 2, -d / 3), new Vector2(0, 2 * d / 3)]
			: [new Vector2(-w / 2, -d / 2), new Vector2(w / 2, -d / 2), new Vector2(w / 2, d / 2), new Vector2(-w / 2, d / 2)];
		const width = Math.min(0.095, 0.14 * Math.min(w, d));
		// Clip each long corner as well as the ends.
		const contour: Vector2[] = [];
		ring.forEach((v, j) => {
			for (const step of [-1, 1]) {
				const toward = ring[(j + step + ring.length) % ring.length]!;
				contour.push(v.clone().addScaledVector(toward.clone().sub(v).normalize(), width * 1.6));
			}
		});
		const inset = contour.map((v, j) => {
			const a = contour[(j + contour.length - 1) % contour.length]!, b = contour[(j + 1) % contour.length]!;
			return a.clone().sub(v).normalize().add(b.clone().sub(v).normalize()).normalize().multiplyScalar(width);
		});
		contour.forEach((a, j) => {
			const k = (j + 1) % contour.length, b = contour[k]!, da = inset[j]!, db = inset[k]!;
			const side = new Vector2(b.y - a.y, a.x - b.x).normalize();
			for (const idx of [0, 1, 2, 2, 1, 3]) {
				const v = idx % 2 ? b : a, sign = idx < 2 ? -1 : 1;
				vertex(id, v.x, v.y, sign * h / 2, side.x, side.y, 0, 0, 0, -sign * width, j % 2 ? 1 : 0);
			}
			for (const sign of [-1, 1]) {
				const z = sign * h / 2;
				strip(id, a, b, da, db, z, sign, width);
				vertex(id, 0, 0, z, 0, 0, sign);
				for (const index of sign > 0 ? [j, k] : [k, j]) {
					const v = contour[index]!, delta = inset[index]!;
					vertex(id, v.x, v.y, z, 0, 0, sign, delta.x, delta.y);
				}
			}
		});
	});
	const geometry = new BufferGeometry();
	for (const [name, data, components] of [
		["position", position, 3], ["normal", normal, 3], ["paint", paint, 3], ["piece", piece, 1], ["cut", cut, 4],
	] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), components));
	return { geometry, artworkCount };
}
