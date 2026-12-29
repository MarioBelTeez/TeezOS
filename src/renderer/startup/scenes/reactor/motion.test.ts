import { PerspectiveCamera, Vector4 } from "three";
import { describe, expect, it } from "vitest";
import { LOGO_PIECES } from "../../logo.ts";
import { CUES as C } from "./cues.ts";
import { armAt, cameraAt, finishAt, boreAt, machineAt, pieceAt, pilotAt, ringAngle, ringAt, wallAt } from "./motion.ts";

describe("Reactor", () => {
	it.each([0, 1, 2, 3])("brakes ring %i continuously and seats it on its cue", (i) => {
		const lock = C.locks[i]!;
		const h = 1e-6;
		const pose = new Vector4();
		const angle = (t: number) => ringAt(pose, i, t).x;
		const release = C.retract + 0.115 + 0.085 * i;
		for (const t of [C.turn, lock, lock + 0.045, lock + 0.12, C.align, C.hold, release, release + 0.43]) {
			const before = angle(t) - angle(t - h);
			const after = angle(t + h) - angle(t);
			expect(Math.abs(before) + Math.abs(after)).toBeLessThan(0.00003);
			expect(Math.abs(before - after) / h).toBeLessThan(0.001);
		}
		expect(Math.abs(ringAngle(i, C.turn))).toBeGreaterThan(0.4);
		expect(ringAngle(i, lock)).toBeCloseTo(0, 8);
		expect(Math.abs(ringAngle(i, lock + 0.045))).toBeCloseTo(Math.PI / 150, 3);
		for (const t of [lock + 0.12, lock + 0.121, C.align]) {
			expect(ringAngle(i, t)).toBe(0);
			expect(angle(t)).toBe(angle(C.align));
			expect(pose.y).toBe(0);
			expect(pose.z).toBe(0);
		}
	});

	it("holds the assembled machine and camera still until ignition", () => {
		const camera = new PerspectiveCamera(30);
		cameraAt(camera, C.hold);
		const eye = camera.position.clone();
		for (const t of [C.ignite, 3.35, C.hold]) {
			cameraAt(camera, t);
			expect(camera.position).toEqual(eye);
			for (let i = 0; i < 6; i++) expect(armAt(i, t)).toBe(1);
			for (let i = 0; i < 4; i++) {
				const p = ringAt(new Vector4(), i, t);
				expect(p.lengthSq()).toBe(1);
				expect(p.w).toBe(1);
			}
		}
	});

	it("puts the light out before the logo stands in front of it", () => {
		expect(pilotAt(C.hold)).toBeGreaterThan(0.9);
		expect(pilotAt(C.ignite + 0.01)).toBe(0);
	});

	it("ends square on at the artwork scale, even after seeking", () => {
		const camera = new PerspectiveCamera(30);
		cameraAt(camera, 0.5);
		cameraAt(camera, 5);
		expect(camera.position.x).toBe(0);
		expect(Math.abs(camera.position.y)).toBe(0);
		expect(camera.position.z * 2 * Math.tan(Math.PI / 12)).toBeCloseTo(21.58, 2);
		expect(camera.quaternion.w).toBeCloseTo(1, 9);
	});

	it("leaves both bookends ungraded and clears all hardware", () => {
		expect(finishAt(2)).toBe(1);
		expect(machineAt(2)).toBe(1);
		for (const t of [0, 4.95, 5, 6, 80]) expect(finishAt(t)).toBe(0);
		for (const t of [0, C.clear, 4.99, 5, 7]) {
			expect(machineAt(t)).toBe(0);
			expect(wallAt(t)).toBe(0);
			expect(boreAt(t)).toBe(0);
			for (let i = 0; i < 4; i++) expect(ringAt(new Vector4(), i, t).w).toBe(0);
		}
	});

	it("seats all ten pieces by 3.85 and keeps them there", () => {
		const pose = new Vector4();
		for (let i = 0; i < LOGO_PIECES; i++) {
			expect(pieceAt(pose, i, C.ignite).w).toBe(0);
			for (const t of [3.85, C.retract, C.clear, 5, 10]) {
				expect(pieceAt(pose, i, t).toArray()).toEqual([0, 0, 0, 1]);
			}
		}
	});
});
