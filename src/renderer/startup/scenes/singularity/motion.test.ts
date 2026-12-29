import { PerspectiveCamera, Triangle, Vector3, Vector4 } from "three";
import { describe, expect, it } from "vitest";
import { logoBody, logoFaces } from "../../logo.ts";
import { CUES as C } from "./cues.ts";
import { arrival, cameraAt, CORE_FROM, finishAt, FRONT_WIDTH, logoTurn, particlesAt, REVEAL_DELAY, surfaceAt } from "./motion.ts";
import { particleGeometry } from "./particles.ts";
import { positionAt } from "./path.ts";

const faces = logoFaces();
const dust = particleGeometry(faces, 1);
const target = dust.getAttribute("goal");
const count = target.count;

describe("Singularity", () => {
	it("has matching positions and one-sided velocities through the pull, vortex and collapse", () => {
		const h = 1e-6;
		let gap = 0, jump = 0;
		for (const t of [C.wake, C.pull, C.vortex, C.collapse, 2.45, C.point, C.gather]) {
			for (let i = 0; i < count; i += 997) {
				const left = positionAt(dust, i, t - h);
				const here = positionAt(dust, i, t);
				const right = positionAt(dust, i, t + h);
				gap = Math.max(gap, left.distanceTo(here), right.distanceTo(here));
				jump = Math.max(jump, left.add(right).addScaledVector(here, -2).length() / h);
			}
		}
		expect(gap).toBeLessThan(0.001);
		expect(jump).toBeLessThan(0.02);
	});

	it("holds every orbit at the origin, then seats only the returning specks", () => {
		// The innermost grain represents the unresolved point once it has stopped.
		expect(positionAt(dust, 0, CORE_FROM).length()).toBe(0);
		let distance = 0, error = 0, loose = 0;
		const goal = new Vector3();
		for (let i = 0; i < count; i++) {
			distance = Math.max(distance, positionAt(dust, i, C.point).length(), positionAt(dust, i, C.burst).length());
			const p = positionAt(dust, i, C.solid);
			if (target.getW(i) < 0) {
				if (p.length() > 1) loose++;
			} else error = Math.max(error, p.distanceTo(goal.fromBufferAttribute(target, i)));
		}
		expect(distance).toBeLessThan(0.1);
		expect(error).toBe(0);
		expect(loose / count).toBeCloseTo(0.08, 3);
	});

	it("lands the frame, T and each pixel in sequence and finishes the whole outline by solid", () => {
		const body = logoBody();
		const waves = Array.from({ length: 9 }, () => ({ first: Infinity, last: 0 }));
		for (const geometry of [faces, body]) {
			const p = geometry.getAttribute("position"), piece = geometry.getAttribute("piece");
			for (let i = 0; i < p.count; i++) {
				const id = piece.getX(i), wave = waves[Math.max(0, id - 1)]!;
				const at = arrival(id, p.getX(i), p.getY(i));
				wave.first = Math.min(wave.first, at);
				wave.last = Math.max(wave.last, at);
			}
		}
		body.dispose();
		const ordered = waves.slice(0, 2).concat(waves.slice(2).sort((a, b) => a.first - b.first));
		for (let i = 1; i < ordered.length; i++) expect(ordered[i]!.first).toBeGreaterThan(ordered[i - 1]!.last);
		expect(ordered[8]!.last + REVEAL_DELAY + FRONT_WIDTH).toBeLessThanOrEqual(C.solid);
	});

	it("stratifies by triangle area and carries the interpolated linear paint", () => {
		const p = faces.getAttribute("position"), c = faces.getAttribute("color");
		const triangle = new Triangle(), sample = new Vector3(), weights = new Vector3();
		const paint = dust.getAttribute("ink"), normal = new Vector3(), offset = new Vector3();
		const areas: number[] = [];
		let total = 0, cumulative = 0, maxError = 0, spread = 0;
		for (let k = 0; k < p.count; k += 3) {
			const area = triangle.setFromAttributeAndIndices(p, k, k + 1, k + 2).getArea();
			areas.push(area);
			total += area;
		}
		let i = 0;
		while (i < count && target.getW(i) < 0) i++;
		const first = i;
		for (const [j, area] of areas.entries()) {
			const k = j * 3;
			cumulative += area;
			triangle.setFromAttributeAndIndices(p, k, k + 1, k + 2);
			triangle.getNormal(normal);
			const end = first + Math.round(cumulative / total * (count - first));
			for (; i < end; i++) {
				sample.fromBufferAttribute(target, i);
				triangle.getBarycoord(sample, weights);
				spread += weights.lengthSq();
				maxError = Math.max(maxError, -weights.x, -weights.y, -weights.z,
					Math.abs(offset.subVectors(triangle.a, sample).dot(normal)));
				for (let channel = 0; channel < 3; channel++) {
					const expected = weights.x * c.getComponent(k, channel) + weights.y * c.getComponent(k + 1, channel)
						+ weights.z * c.getComponent(k + 2, channel);
					maxError = Math.max(maxError, Math.abs(expected - paint.getComponent(i, channel)));
				}
			}
		}
		expect(i - first).toBeGreaterThan(100000);
		// Uniform triangle weights each have second moment 1/6.
		expect(spread / (i - first)).toBeCloseTo(0.5, 2);
		expect(maxError).toBeLessThan(0.0001);
	});

	it("opens flat and leaves only the centred, ungraded artwork after clear", () => {
		const camera = new PerspectiveCamera(30);
		expect(finishAt(0)).toBe(0);
		expect(particlesAt(0)).toBe(false);
		expect(surfaceAt(0)).toBe(false);
		expect(particlesAt(C.vortex)).toBe(true);
		expect(finishAt(C.vortex)).toBe(1);
		for (const t of [C.clear, 4.45, C.end, 20]) {
			cameraAt(camera, t);
			expect(camera.position.toArray().slice(0, 2)).toEqual([0, 0]);
			expect(2 * camera.position.z * Math.tan(camera.fov * Math.PI / 360)).toBeCloseTo(21.58, 5);
			expect(logoTurn(new Vector4(), t).toArray()).toEqual([1, 0, 1, 0]);
			expect(finishAt(t)).toBe(0);
			expect(particlesAt(t)).toBe(false);
			expect(surfaceAt(t)).toBe(true);
		}
	});
});
