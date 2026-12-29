import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { CUES } from "./cues.ts";
import { backgroundMix, cameraAt, finishAt, headAt, RADIUS } from "./path.ts";
import { Ribbon } from "./ribbon.ts";

const head = (t: number) => headAt(new Vector3(), t);

describe("Genesis", () => {
	it.each(Object.entries(CUES))("joins position and velocity through %s", (_, t) => {
		const h = 0.00001;
		const p = head(t);
		const left = p.clone().sub(head(t - h)).divideScalar(h);
		const right = head(t + h).sub(p).divideScalar(h);
		expect(left.distanceTo(right)).toBeLessThan(0.025);
		expect(head(t - h).lerp(head(t + h), 0.5).distanceTo(p)).toBeLessThan(1e-6);
	});

	it("banks onto the sphere and holds its compressed radius at release", () => {
		expect(head(CUES.flyby).z).toBeGreaterThan(26);
		expect(head(CUES.orbit).length()).toBeCloseTo(RADIUS, 8);
		expect(head(CUES.compress).length()).toBeCloseTo(RADIUS, 8);
		expect(head(CUES.release).length()).toBeCloseTo(0.4 * RADIUS, 8);
	});

	it("resets the camera even after a flyby", () => {
		const camera = new PerspectiveCamera(30, 16 / 9);
		cameraAt(camera, CUES.flyby);
		cameraAt(camera, 4);
		expect(camera.position.toArray()).toEqual([0, 0, 9.54 / 0.442 / 2 / Math.tan(Math.PI / 12)]);
		expect(camera.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
		expect(camera.fov).toBe(30);
		expect(camera.zoom).toBe(1);
	});

	it("keeps both banks in a portrait window when scrubbing backwards", () => {
		const camera = new PerspectiveCamera(30, 0.54, 0.1, 200);
		const ribbon = new Ribbon(0.65);
		const point = new Vector3();
		let widest = 0;
		for (const t of [1.85, 1.38, 1.28, 1.12]) {
			cameraAt(camera, t);
			camera.updateMatrixWorld();
			ribbon.update(t, camera);
			const p = ribbon.getAttribute("position");
			const width = ribbon.getAttribute("halfWidth");
			for (let i = 0; i < ribbon.drawRange.count; i++) {
				const j = ribbon.index!.getX(i);
				const sign = j % 2 ? 1 : -1;
				point.fromBufferAttribute(p, j);
				point.x += sign * width.getX(j);
				point.y += sign * width.getY(j);
				point.z += sign * width.getZ(j);
				widest = Math.max(widest, Math.abs(point.project(camera).x));
			}
		}
		ribbon.dispose();
		expect(widest).toBeLessThan(1);
	});

	it("opens flat and hands off the unlit artwork", () => {
		expect(backgroundMix(0)).toBe(0);
		expect(backgroundMix(CUES.lightsUp)).toBe(1);
		for (const t of [4, 4.5, 80]) {
			expect(backgroundMix(t)).toBe(0);
			for (const amount of Object.values(finishAt(t))) expect(amount).toBe(0);
		}
	});
});
