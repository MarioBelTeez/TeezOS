import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { carGeometry } from "./car.ts";
import { CUES as C } from "./cues.ts";
import {
	cameraAt, distanceAt, driftAt, FINAL_Z, finishAt, shotAt, speedAt, trackDistance, trackHeading, trackX, trackY,
} from "./motion.ts";
import { titaniumGeometry } from "./titanium.ts";

describe("Overdrive", () => {
	it("travels continuously at the stated speed, including shifts", () => {
		for (let i = 0; i < 240; i++) {
			const t = C.launch + i / 100;
			const step = distanceAt(t + 0.01) - distanceAt(t);
			expect(step).toBeGreaterThan(0);
			expect(step / 0.01).toBeCloseTo(speedAt(t + 0.005), 0);
		}
		for (const g of C.gears) {
			expect(speedAt(g + 0.17)).toBeLessThan(speedAt(g));
			expect(speedAt(g + 0.45)).toBeGreaterThan(speedAt(g));
			for (const t of [g, g + 0.17, g + 0.42]) {
				expect(speedAt(t - 1e-7)).toBeCloseTo(speedAt(t + 1e-7), 3);
				expect(distanceAt(t - 1e-7)).toBeCloseTo(distanceAt(t + 1e-7), 3);
			}
		}
	});

	it("cuts to a single shot on the cue and holds only the artwork after clear", () => {
		const cuts = [0, C.ignition, ...C.macros, C.grid, C.launch, C.track, C.impact, C.clear];
		const shots = ["blank", "ignition", "carbon", "turbine", "gears", "exhaust", "grid", "run", "track", "metal", "art"];
		cuts.forEach((t, i) => {
			expect(shotAt(t)).toBe(shots[i]);
			if (i) expect(shotAt(t - 1e-6)).toBe(shots[i - 1]);
		});
		expect(finishAt(0)).toBe(0);
		for (const t of [C.clear, C.end, 50]) {
			expect(shotAt(t)).toBe("art");
			expect(finishAt(t)).toBe(0);
		}
	});

	it("locks to the final camera even when seeking backwards", () => {
		const camera = new PerspectiveCamera();
		for (const aspect of [21 / 9, 16 / 9, 4 / 3, 0.32]) {
			camera.aspect = aspect;
			for (const t of [C.end, C.clear, C.click]) {
				cameraAt(camera, 3.21);
				cameraAt(camera, t);
				expect(camera.position.x).toBe(0);
				expect(camera.position.y).toBe(0);
				expect(camera.quaternion.w).toBe(1);
				expect(camera.fov).toBe(30);
				expect(camera.zoom).toBe(Math.min(1, aspect / 0.54));
				expect(2 * camera.position.z * Math.tan(Math.PI / 12)).toBeCloseTo(21.58, 8);
			}
		}
	});

	it("winds the machined walls and both bevels outwards", () => {
		const g = titaniumGeometry(), a = g.attributes;
		const p = new Vector3(), q = new Vector3(), r = new Vector3(), n = new Vector3();
		function vertex(v: Vector3, i: number) {
			v.fromBufferAttribute(a.position!, i);
			v.x += a.cut!.getX(i);
			v.y += a.cut!.getY(i);
			v.z += a.cut!.getZ(i);
		}
		let reversed = 0, walls = 0;
		for (let i = 0; i < a.position!.count; i += 3) {
			const kind = a.cut!.getW(i);
			if (kind !== 1 && kind !== 2) continue;
			vertex(p, i);
			vertex(q, i + 1);
			vertex(r, i + 2);
			n.fromBufferAttribute(a.normal!, i);
			if (q.sub(p).cross(r.sub(p)).dot(n) <= 0) reversed++;
			walls++;
		}
		expect(walls).toBeGreaterThan(0);
		expect(reversed).toBe(0);
		g.dispose();
	});

	it("places the rear axle on the bar and stem at their cues", () => {
		for (const [t, x, y, angle] of [
			[C.barFrom, -2.45, 1.205, 0], [C.barTo, 2.31, 1.205, 0],
			[C.stemFrom, -0.08, 3.595, 1.5 * Math.PI], [C.stemTo, -0.08, -4.62, 1.5 * Math.PI],
		] as const) {
			const s = trackDistance(t);
			expect(trackX(s)).toBeCloseTo(x, 9);
			expect(trackY(s)).toBeCloseTo(y, 9);
			expect(trackHeading(s)).toBeCloseTo(angle, 9);
		}
		expect(trackY(trackDistance(C.traceTo - 0.01)) + 0.6).toBeLessThan(-21.58 / 2);
	});

	it("keeps positive continuous speed and heading through the slide", () => {
		const h = 1e-5;
		let min = Infinity, jump = 0, yaw = 0;
		for (let i = 0; i <= 1760; i++) {
			const t = C.track + i / 1000;
			const a = trackDistance(t - h), b = trackDistance(t), c = trackDistance(t + h);
			min = Math.min(min, (c - a) / (2 * h));
			jump = Math.max(jump, Math.abs(c + a - 2 * b) / h);
			yaw = Math.max(yaw, Math.abs(trackHeading(c) + driftAt(c) - trackHeading(a) - driftAt(a)));
		}
		expect(min).toBeGreaterThan(12);
		expect(jump).toBeLessThan(0.005);
		expect(yaw).toBeLessThan(0.0004);
	});

	it("moves the overhead camera C1 and freezes on the final framing", () => {
		const camera = new PerspectiveCamera(), h = 1e-5;
		const a = new Vector3(), b = new Vector3();
		let jump = 0;
		for (let i = 1; i <= 1939; i++) {
			const t = C.track + i / 1000;
			cameraAt(camera, t - h);
			a.copy(camera.position);
			cameraAt(camera, t);
			b.copy(camera.position);
			expect(camera.quaternion.w).toBe(1);
			cameraAt(camera, t + h);
			jump = Math.max(jump, a.add(camera.position).addScaledVector(b, -2).length() / h);
		}
		expect(jump).toBeLessThan(0.01);
		for (const t of [C.silence, C.impact - h]) {
			cameraAt(camera, t);
			expect(camera.position.toArray()).toEqual([0, 0, FINAL_Z]);
		}
	});

	it("fits even the steered car and wing tips until the bottom exit", () => {
		const camera = new PerspectiveCamera(), p = new Vector3();
		for (const aspect of [21 / 9, 16 / 9, 4 / 3, 0.7]) {
			camera.aspect = aspect;
			let limit = 0;
			for (let i = 0; i <= 1400; i++) {
				const t = C.track + 0.08 + i / 1000, s = trackDistance(t), yaw = trackHeading(s) + driftAt(s);
				cameraAt(camera, t);
				camera.updateMatrixWorld();
				for (const x of [-0.61, 2.55]) for (const y of [-0.67, 0.67]) {
					p.set(trackX(s) + x * Math.cos(yaw) - y * Math.sin(yaw),
						trackY(s) + x * Math.sin(yaw) + y * Math.cos(yaw), 0.56).project(camera);
					limit = Math.max(limit, Math.abs(p.x), Math.abs(p.y));
				}
			}
			expect(limit).toBeLessThan(1);
		}
	});

	it("winds every car triangle outwards, including the caps", () => {
		const g = carGeometry(), index = g.index!, p = g.attributes.position!, n = g.attributes.normal!;
		const a = new Vector3(), b = new Vector3(), c = new Vector3(), normal = new Vector3();
		let reversed = 0, volume = 0;
		for (let i = 0; i < index.count; i += 3) {
			const j = index.getX(i), k = index.getX(i + 1), l = index.getX(i + 2);
			a.fromBufferAttribute(p, j);
			b.fromBufferAttribute(p, k);
			c.fromBufferAttribute(p, l);
			const face = b.sub(a).cross(c.sub(a));
			volume += a.dot(face) / 6;
			normal.fromBufferAttribute(n, j).add(c.fromBufferAttribute(n, k)).add(c.fromBufferAttribute(n, l));
			if (face.dot(normal) <= 0) reversed++;
		}
		expect(volume).toBeGreaterThan(0);
		expect(reversed).toBe(0);
		g.dispose();
	});
});
