import { Vector4 } from "three";
import { describe, expect, it } from "vitest";
import { CUES as C } from "./cues.ts";
import { cameraAt, heartAt, logoAt, newLogo, stanceAt, VIEW_HEIGHT } from "./motion.ts";
import { MAX_JOINTS, POSES } from "./poses.ts";
import { newStance } from "./puppet.ts";

const WIDE = 16 / 9;

describe("Mochi", () => {
	it("starts with nothing and ends on the plain logo, square on and in the middle", () => {
		expect(stanceAt(newStance(), 0, WIDE, logoAt(newLogo(), 0, WIDE)).visible).toBe(false);
		expect(logoAt(newLogo(), 0, WIDE).visible).toBe(false);
		for (const t of [C.clear, C.end, 30]) {
			const logo = logoAt(newLogo(), t, WIDE);
			for (const [key, value] of Object.entries({ x: 0, y: 0, scale: 1, squash: 1, turn: 0, roll: 0, nod: 0, candy: 0, shine: 0 })) expect(logo[key as "x"], `${key} at ${t}`).toBeCloseTo(value, 9);
			expect(stanceAt(newStance(), t, WIDE, logo).visible).toBe(false);
			const [x, y, zoom] = cameraAt(t, WIDE);
			expect(Math.abs(x) + Math.abs(y) + Math.abs(zoom - 1)).toBe(0);
		}
	});

	it("draws any moment the same, whatever was drawn before it", () => {
		const used = newStance(), logo = newLogo();
		for (let t = 0; t < C.end; t += 0.05) stanceAt(used, t, WIDE, logoAt(logo, t, WIDE));
		for (const t of [1.1, 2.4, 3.6, 4.7, 5.8, 6.3]) expect(stanceAt(used, t, WIDE, logoAt(logo, t, WIDE))).toEqual(stanceAt(newStance(), t, WIDE, logoAt(newLogo(), t, WIDE)));
	});

	it("moves without jumps inside a pose, and bends no joint too far", () => {
		const step = 1 / 240;
		let before = newStance();
		for (let t: number = C.ears; t < C.gone; t += step) {
			const now = stanceAt(newStance(), t, WIDE, logoAt(newLogo(), t, WIDE));
			if (now.visible) for (const [name, angle] of Object.entries(now.muscles)) expect(Math.abs(angle), `${name} at ${t.toFixed(2)}`).toBeLessThan(1.3);
			// 260 units a second is the jump from below the screen.
			if (before.visible && now.visible && before.pose === now.pose) expect(Math.hypot(now.x - before.x, now.y - before.y), `${now.pose} at ${t.toFixed(3)}`).toBeLessThan(260 * step * 2);
			before = now;
		}
	});

	it("closes the first heart over the whole screen before the scene behind it changes, and opens the last one past every corner", () => {
		for (const aspect of [0.5, 1, WIDE, 21 / 9, 32 / 9]) {
			const love = new Vector4(), corner = (VIEW_HEIGHT / 2) * Math.hypot(aspect, 1) / cameraAt(C.end, aspect)[2];
			// A circle of 0.35 around its middle fits in the heart.
			expect(heartAt(love, C.burst - 0.05, aspect)).toBe(true);
			expect(love.z * 0.35).toBeGreaterThan(corner);
			expect(heartAt(love, C.end, aspect)).toBe(true);
			expect(love.w * 0.35).toBeGreaterThan(corner);
		}
	});

	it("has room in the shader for every pose's joints", () => {
		for (const [name, pose] of Object.entries(POSES)) expect(pose.joints.length, name).toBeLessThanOrEqual(MAX_JOINTS);
	});
});
