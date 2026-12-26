import { describe, expect, test } from "vitest";
import { arrowsFor, labelSize, layoutScene, type MapBox, type MapLayout } from "./map-layout.ts";
import type { MapAgent, MapScene } from "./map-scenes.ts";
import type { AgentNode } from "./tree.ts";

const node = (id: string, parentId: string | null): AgentNode => ({
	id, parentId, kind: parentId ? "subagent" : "chat", title: id, model: "", status: "running", startedAt: 0, endedAt: null, current: "", steps: [],
});
const agent = (id: string, children: readonly MapAgent[] = []): MapAgent => ({ node: node(id, "root"), title: id, children });
const sceneOf = (agents: readonly MapAgent[]): MapScene => ({ root: node("root", null), agents, hidden: 0 });
const flat = (count: number): readonly MapAgent[] => Array.from({ length: count }, (_, i) => agent(`a${i}`));
const nested = [agent("a", [agent("a1", [agent("a11")]), agent("a2")]), agent("b"), agent("c", [agent("c1"), agent("c2"), agent("c3")]), agent("d"), agent("e")];

const WIDTHS = [300, 326, 480, 560, 760, 1031, 1032, 1400, 1520, 2400];
const SCENES = [flat(1), flat(2), flat(3), flat(7), flat(24), nested];

type Rect = { readonly id: string; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
/** A box together with the name written under it. */
const rectOf = (box: MapBox, label: number): Rect => ({ id: box.id, left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height + label });
const rectsOf = (layout: MapLayout): readonly Rect[] => [rectOf(layout.root, layout.rootLabelHeight), ...layout.boxes.map((box) => rectOf(box, layout.labelHeight))];

/** Points along a path made of M, L and Q, a few pixels apart. */
function pointsOn(d: string): readonly (readonly [number, number])[] {
	const points: (readonly [number, number])[] = [];
	let at: readonly [number, number] = [0, 0];
	for (const part of d.match(/[MLQ][^MLQ]+/g) ?? []) {
		const n = part.slice(1).trim().split(/\s+/).map(Number);
		const to = [n.at(-2) ?? 0, n.at(-1) ?? 0] as const;
		const control = part[0] === "Q" ? ([n[0] ?? 0, n[1] ?? 0] as const) : ([(at[0] + to[0]) / 2, (at[1] + to[1]) / 2] as const);
		const from = at;
		for (let i = part[0] === "M" ? 60 : 0; i <= 60; i += 1) {
			const t = i / 60;
			const mix = (axis: 0 | 1): number => (1 - t) ** 2 * from[axis] + 2 * (1 - t) * t * control[axis] + t ** 2 * to[axis];
			points.push([mix(0), mix(1)]);
		}
		at = to;
	}
	return points;
}

const parents = (agents: readonly MapAgent[], parent = "root"): readonly (readonly [string, string])[] =>
	agents.flatMap((a) => [[a.node.id, parent] as const, ...parents(a.children, a.node.id)]);

describe("layoutScene", () => {
	test("a chat alone is just its box and its name, in the middle", () => {
		const layout = layoutScene(sceneOf([]), 600);
		expect(layout.boxes).toEqual([]);
		expect(layout.links).toEqual([]);
		expect(layout.root.y).toBe(0);
		expect(layout.root.x + layout.root.width / 2).toBe(300);
		expect(layout.height).toBe(layout.root.height + layout.rootLabelHeight);
	});

	test("the chat is at the bottom centre, the first two agents above it to the left and right", () => {
		for (const width of WIDTHS) {
			const { root, boxes } = layoutScene(sceneOf(flat(2)), width);
			const [left, right] = boxes;
			if (!left || !right) throw new Error("two boxes expected");
			expect(left.x + left.width).toBeLessThan(width / 2);
			expect(right.x).toBeGreaterThan(width / 2);
			expect(left.y).toBe(right.y);
			expect(root.y).toBeGreaterThan(left.y + left.height);
			expect(root.width).toBeGreaterThan(left.width);
		}
	});

	test("nothing overlaps or leaves the panel, at any width", () => {
		for (const width of WIDTHS)
			for (const agents of SCENES) {
				const layout = layoutScene(sceneOf(agents), width);
				const rects = rectsOf(layout);
				expect(layout.boxes).toHaveLength(parents(agents).length);
				for (const [i, a] of rects.entries()) {
					expect(a.left, `${a.id} at ${width}`).toBeGreaterThanOrEqual(-0.01);
					expect(a.right, `${a.id} at ${width}`).toBeLessThanOrEqual(width + 0.01);
					expect(a.top).toBeGreaterThanOrEqual(0);
					expect(a.bottom).toBeLessThanOrEqual(layout.height);
					for (const b of rects.slice(i + 1)) {
						const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
						expect(apart, `${a.id} and ${b.id} at ${width}`).toBe(true);
					}
				}
			}
	});

	test("a link joins an agent to its own parent and touches no other box or name", () => {
		for (const width of WIDTHS)
			for (const agents of SCENES) {
				const layout = layoutScene(sceneOf(agents), width);
				const rects = rectsOf(layout);
				const inside = (rect: Rect | undefined, [x, y]: readonly [number, number]): boolean =>
					rect !== undefined && x > rect.left && x < rect.right && y > rect.top && y < rect.bottom;
				const parentOf = new Map(parents(agents));
				expect(layout.links).toHaveLength(layout.boxes.length);
				for (const link of layout.links) {
					const points = pointsOn(link.d);
					const parent = parentOf.get(link.id);
					expect(inside(rects.find((r) => r.id === parent), points[0] ?? [0, 0]), `${link.id} starts in ${parent} at ${width}`).toBe(true);
					expect(inside(rects.find((r) => r.id === link.id), points.at(-1) ?? [0, 0]), `${link.id} ends in its box at ${width}`).toBe(true);
					for (const rect of rects) {
						if (rect.id === link.id || rect.id === parent) continue;
						expect(points.some((p) => inside(rect, p)), `${link.id} over ${rect.id} at ${width}`).toBe(false);
					}
				}
			}
	});

	test("the measured length is the path's length", () => {
		for (const link of layoutScene(sceneOf(nested), 1400).links) {
			const points = pointsOn(link.d);
			const length = points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - (points[i]?.[0] ?? 0), y - (points[i]?.[1] ?? 0)), 0);
			expect(Math.abs(length - link.length)).toBeLessThan(2);
		}
	});

	test("an agent that joins leaves the others where they are, seen from the chat", () => {
		const places = (count: number, width: number): Map<string, string> => {
			const { root, boxes, links } = layoutScene(sceneOf(flat(count)), width);
			const keys = new Map(links.map((link) => [link.id, link.key]));
			return new Map(boxes.map((box) => [box.id, `${box.x - root.x} ${box.y - root.y} ${keys.get(box.id)}`]));
		};
		for (const width of [326, 1400])
			for (let count = 1; count < 9; count += 1) {
				const after = places(count + 1, width);
				for (const [id, place] of places(count, width)) expect(after.get(id)).toBe(place);
			}
	});

	test("a link keeps its key while the panel is resized", () => {
		const keys = (width: number): readonly string[] => layoutScene(sceneOf(nested), width).links.map((link) => link.key);
		expect(keys(700)).toEqual(keys(900));
		expect(new Set(keys(700)).size).toBe(keys(700).length);
	});

	test("a wide panel puts more agents side by side", () => {
		const rows = (width: number): number => new Set(layoutScene(sceneOf(flat(12)), width).boxes.map((box) => box.y)).size;
		expect([rows(326), rows(1100), rows(1600)]).toEqual([6, 3, 2]);
	});
});

describe("arrowsFor", () => {
	test("spreads the row evenly, never fewer than two nor more than ten", () => {
		expect(arrowsFor(10)).toEqual({ count: 2, step: 50 });
		expect(arrowsFor(150)).toEqual({ count: 5, step: 20 });
		expect(arrowsFor(5000)).toEqual({ count: 10, step: 10 });
	});
});

describe("labelSize", () => {
	test("a short name is as large as asked, a long one shrinks to fit, down to a readable size", () => {
		expect(labelSize("Opus", 240, 52)).toBe(52);
		expect(labelSize("Gemini 3.8 Flash", 120, 21)).toBeLessThan(21);
		expect(labelSize("a-local-model-with-a-very-long-name", 120, 21)).toBe(14);
		expect(labelSize("", 120, 21)).toBe(21);
	});
});
