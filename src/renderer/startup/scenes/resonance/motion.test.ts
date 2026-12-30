import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { logoBody, logoFaces, LOGO_PIECES } from "../../logo.ts";
import { CUES as C } from "./cues.ts";
import { cameraAt, finishAt, FLOOR, pieceAt, stageAt } from "./motion.ts";

describe("Resonance", () => {
	it("seats every piece exactly and keeps it seated on a backwards seek", () => {
		const m = new Matrix4();
		for (let i = 0; i < LOGO_PIECES; i++) {
			for (const t of [C.end + 1, C.clear, C.settle, C.lock]) {
				pieceAt(m, i, C.world);
				expect(m.equals(new Matrix4())).toBe(false);
				pieceAt(m, i, t);
				expect(m.equals(new Matrix4())).toBe(true);
			}
		}
	});

	it("travels continuously through the notes and the staggered arrivals", () => {
		const m = new Matrix4(), p = new Vector3(), q = new Quaternion(), s = new Vector3();
		const last = p.clone(), turn = q.clone(), scale = s.clone();
		let distance = 0, angle = 0, growth = 0;
		for (let i = 0; i < LOGO_PIECES; i++) {
			for (let k = 0; k <= 4000; k++) {
				pieceAt(m, i, k / 1000);
				m.decompose(p, q, s);
				if (k) {
					distance = Math.max(distance, p.distanceTo(last));
					angle = Math.max(angle, q.angleTo(turn));
					growth = Math.max(growth, s.distanceTo(scale));
				}
				last.copy(p);
				turn.copy(q);
				scale.copy(s);
			}
		}
		expect(distance).toBeLessThan(0.2);
		expect(angle).toBeLessThan(0.035);
		expect(growth).toBeLessThan(0.065);
	});

	it("keeps the entire moving artwork ahead of the camera and above the floor", () => {
		const camera = new PerspectiveCamera(30, 16 / 9);
		const matrices = Array.from({ length: LOGO_PIECES }, () => new Matrix4());
		const point = new Vector3();
		let nearest = Infinity, lowest = Infinity;
		for (const geometry of [logoBody(), logoFaces()]) {
			const p = geometry.getAttribute("position"), id = geometry.getAttribute("piece");
			for (let k = 0; k < C.settle * 60; k++) {
				cameraAt(camera, k / 60);
				camera.updateMatrixWorld();
				matrices.forEach((m, i) => pieceAt(m, i, k / 60));
				for (let j = 0; j < p.count; j++) {
					point.fromBufferAttribute(p, j).applyMatrix4(matrices[id.getX(j)]!);
					lowest = Math.min(lowest, point.y);
					nearest = Math.min(nearest, -point.applyMatrix4(camera.matrixWorldInverse).z);
				}
			}
			geometry.dispose();
		}
		expect(nearest).toBeGreaterThan(1);
		expect(lowest).toBeGreaterThan(FLOOR);
	});

	it("holds a centred 21.58 unit view, allowing room for the outline in portrait", () => {
		for (const aspect of [21 / 9, 16 / 9, 4 / 3, 0.42]) {
			const camera = new PerspectiveCamera(30, aspect);
			for (const t of [C.settle, C.clear, C.end + 2]) {
				cameraAt(camera, C.world);
				cameraAt(camera, t);
				expect(camera.position.toArray().slice(0, 2)).toEqual([0, 0]);
				expect(camera.quaternion.angleTo(new Quaternion())).toBe(0);
				const height = 2 * camera.position.z * Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
				if (aspect >= 1) expect(height).toBeCloseTo(21.58, 9);
				expect(height * aspect).toBeGreaterThan(10);
			}
		}
	});

	it("bypasses the world and all grading at the endpoints", () => {
		expect(stageAt(0)).toBe("blank");
		expect(finishAt(0)).toBe(0);
		expect(stageAt(C.world)).toBe("world");
		expect(finishAt(C.world)).toBe(1);
		for (const t of [C.clear, C.end, 30]) {
			expect(finishAt(t)).toBe(0);
			expect(stageAt(t)).toBe("artwork");
		}
	});
});
