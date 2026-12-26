import { expect, it } from "vitest";
import { curveBetween, flightMs, lengthOfCurve, pointOn } from "./paths.ts";
import { fitTeam, pixelSteps, type Fit } from "./scale.ts";

const team = (count: number) => Array.from({ length: count + 1 }, (_, i) => ({ id: String(i), parentId: i ? "0" : null }));

it.each([300, 350, 480, 559, 560, 768, 1000, 1440, 1700, 2400])("fits one to twelve workers and their labels at %i px", (width) => {
	for (const ratio of [1, 1.25, 1.5, 2]) {
		let last: Fit | null = null;
		for (let n = 1; n <= 12; n++) {
			last = fitTeam(team(n), width, 800, 600, ratio, last);
			const { unit, pixels, labels, arrangement, up } = last;
			expect(Number.isInteger(pixels)).toBe(true);
			expect(unit * ratio).toBeCloseTo(pixels);
			expect(arrangement.spots.size).toBe(n + 1);
			const boxes = [...arrangement.spots].map(([id, { x, y }]) => {
				const root = id === "0";
				const half = Math.max(root ? 64 : 48, (root ? labels.rootWidth : labels.width) / unit) / 2;
				return { left: x - half, right: x + half, top: y - (root ? up.root : up.agent), bottom: y + (root ? labels.rootHeight : labels.height) / unit };
			});
			expect(boxes.every((a) => a.left >= -0.5 && a.right <= arrangement.width + 0.5 && a.top >= 0 && a.bottom <= arrangement.height + 0.5)).toBe(true);
			expect(boxes.every((a, i) => boxes.slice(i + 1).every((b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top))).toBe(true);
		}
	}
});

it("keeps the centre and the existing workers on their sides as one joins", () => {
	const first = fitTeam(team(2), 1200, 900, 900, 1.5, null);
	const next = fitTeam(team(3), 1200, 900, 900, 1.5, first);
	for (const fit of [first, next]) {
		const { spots, width } = fit.arrangement;
		expect(spots.get("0")?.x).toBe(width / 2);
		expect(spots.get("1")?.x).toBeGreaterThan(width / 2);
		expect(spots.get("2")?.x).toBeLessThan(width / 2);
	}
	expect(pixelSteps(800, 1.5)).toEqual([3, 2]);
});

it("bows opposite ways, lands exactly and bounds long flights", () => {
	const a = { x: 0, y: 20 };
	const b = { x: 100, y: 20 };
	const path = curveBetween(a, b);
	expect(pointOn(path, 0)).toEqual(a);
	expect(pointOn(path, 1)).toEqual(b);
	expect(pointOn(path, 0.5).y).toBeLessThan(20);
	expect(pointOn(curveBetween(b, a), 0.5).y).toBeGreaterThan(20);
	expect(lengthOfCurve(path)).toBeGreaterThan(100);
	expect(lengthOfCurve(curveBetween(a, a))).toBe(0);
	expect(flightMs(10000)).toBe(flightMs(20000));
});
