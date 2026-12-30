import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { LOGO_SILHOUETTES, LOGO_SIZE } from "../../logo-data.ts";
import { CUES as C } from "./cues.ts";
import { cameraAt, distanceAt, finishAt, shotAt, speedAt, windTime } from "./motion.ts";
import { makeField, FIELD_SIZE, FIELD_WIDTH } from "./field.ts";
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
		const cuts = [0, C.ignition, ...C.macros, C.grid, C.launch, C.wind, C.impact, C.clear];
		const shots = ["blank", "ignition", "carbon", "turbine", "gears", "exhaust", "grid", "run", "wind", "metal", "art"];
		cuts.forEach((t, i) => {
			expect(shotAt(t)).toBe(shots[i]);
			if (i) expect(shotAt(t - 1e-6)).toBe(shots[i - 1]);
		});
		expect(finishAt(0)).toBe(0);
		for (const t of [C.clear, C.end, 50]) {
			expect(shotAt(t)).toBe("art");
			expect(finishAt(t)).toBe(0);
		}
		expect(windTime(C.impact - 1e-6)).toBe(windTime(C.silence));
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

	it("keeps the wind mask closed over every silhouette, including adjoining pixels", () => {
		const field = makeField();
		const data = field.image.data!;
		const scale = FIELD_SIZE / FIELD_WIDTH;
		// The output clips the interpolated signed distance at zero. Check all
		// four texels supporting every interior sample against the actual paths.
		let leaks = 0, outside = 0;
		for (let y = 0; y < LOGO_SIZE; y += 7) for (let x = 0; x < LOGO_SIZE; x += 7) {
			const inside = LOGO_SILHOUETTES.some(({ points }) => {
				let hit = false;
				for (let i = 0; i < points.length; i++) {
					const [a, b] = points[i]!, [c, d] = points[(i + 1) % points.length]!;
					if ((b > y) !== (d > y) && x < a + (c - a) * (y - b) / (d - b)) hit = !hit;
				}
				return hit;
			});
			const u = Math.floor((x - 512) / 100 * scale + FIELD_SIZE / 2 - 0.5);
			const v = Math.floor((512 - y) / 100 * scale + FIELD_SIZE / 2 - 0.5);
			const k = v * FIELD_SIZE + u;
			for (const j of [k, k + 1, k + FIELD_SIZE, k + FIELD_SIZE + 1]) {
				if (data[4 * j]! > 128) {
					if (inside) leaks++;
					else outside++;
				}
			}
		}
		expect(leaks).toBe(0);
		expect(outside).toBeGreaterThan(40000);
		field.dispose();
	});
});
