import type { Point } from "./paths.ts";

/**
 * Where everyone stands, in art pixels: the chat in the middle, its agents on
 * a ring around it, and a subagent beyond its own parent. A character's place
 * is the point between its feet; its name goes below, so what must not overlap
 * is the box around both.
 *
 * When someone joins, the others keep their order round the ring and move as
 * little as they can: `before` says where they stood.
 */

export type Place = { readonly id: string; readonly parentId: string | null };
/** The box around a character and its name: this wide, this far up and down from between its feet. */
export type Size = { readonly width: number; readonly up: number; readonly down: number };
export type Sizes = {
	readonly root: Size;
	readonly agent: Size;
	/** Free space on every side of a box. */
	readonly gap: number;
};
export type Arrangement = { readonly width: number; readonly height: number; readonly spots: ReadonlyMap<string, Point> };
export type Spots = ReadonlyMap<string, Point>;

/** Boxes are placed by their middles, with the chat's middle at 0, 0; the feet follow at the end. */
type Box = { readonly x: number; readonly y: number; readonly size: Size };

/** The ring as tight as it gets, and how far out it starts when there is room. */
const TIGHT = 40;
const ROOMY = 104;
const STEP = 4;
const MAX_RING = 1600;
/** A ring is this much wider than high at most: panels are wide, and paths to the sides are the easiest to follow. */
const MAX_ASPECT = 1.7;
const RING_SAMPLES = 240;

const heightOf = (size: Size): number => size.up + size.down;

function overlaps(a: Box, b: Box, gap: number): boolean {
	return Math.abs(a.x - b.x) < (a.size.width + b.size.width) / 2 + gap && Math.abs(a.y - b.y) < (heightOf(a.size) + heightOf(b.size)) / 2 + gap;
}

/** Points evenly spaced along an ellipse, clockwise from the top. */
function ringPoints(rx: number, ry: number, count: number, startAtTop: boolean): readonly Point[] {
	const outline: Point[] = [];
	const lengths = [0];
	for (let i = 0; i <= RING_SAMPLES; i += 1) {
		const angle = (i / RING_SAMPLES) * 2 * Math.PI;
		const point = { x: rx * Math.sin(angle), y: -ry * Math.cos(angle) };
		const last = outline.at(-1);
		if (last) lengths.push((lengths.at(-1) ?? 0) + Math.hypot(point.x - last.x, point.y - last.y));
		outline.push(point);
	}
	const around = lengths.at(-1) ?? 0;
	return Array.from({ length: count }, (_, index) => {
		const target = ((index + (startAtTop ? 0 : 0.5)) / count) * around;
		const next = Math.max(1, lengths.findIndex((length) => length >= target));
		const [from, to] = [outline[next - 1], outline[next]];
		const [low, high] = [lengths[next - 1] ?? 0, lengths[next] ?? 1];
		if (!from || !to) return { x: 0, y: -ry };
		const t = (target - low) / (high - low || 1);
		return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
	});
}

/** The smallest ring, from `start` outwards, on which nobody touches anybody. Null when the width does not allow one. */
function fitRing(count: number, width: number, sizes: Sizes, start: number, roomForPaths: number): readonly Point[] | null {
	const widest = (width - sizes.agent.width) / 2;
	const aspect = Math.min(MAX_ASPECT, Math.max(1, width / 300));
	const root: Box = { x: 0, y: 0, size: sizes.root };
	// An even team stands left and right of the middle, an odd one has its odd member on top; nobody stands under the chat's name.
	const usual = count % 2 === 1;
	for (let ry = start; ry < MAX_RING; ry += STEP) {
		for (const startAtTop of [usual, !usual]) {
			const points = ringPoints(Math.min(widest, ry * aspect), ry, count, startAtTop);
			const boxes = points.map((point): Box => ({ ...point, size: sizes.agent }));
			const free = boxes.every((box, i) => !overlaps(box, root, roomForPaths) && boxes.slice(i + 1).every((other) => !overlaps(box, other, sizes.gap)));
			if (free) return points;
		}
	}
	return null;
}

/** Too narrow for anyone beside the chat: pairs above and below it, with the way to it free between them. */
function columnPoints(count: number, width: number, sizes: Sizes, between: number): readonly Point[] {
	const tall = heightOf(sizes.agent);
	const side = Math.min((width - sizes.agent.width) / 2, (sizes.agent.width + sizes.gap) * 0.62);
	const rows = Math.ceil(count / 2);
	const points: Point[] = [];
	for (let row = 0; row < rows; row += 1) {
		// By turns above and below, further and further out.
		const up = row % 2 === 0 ? -1 : 1;
		const y = up * ((heightOf(sizes.root) + tall) / 2 + between + Math.floor(row / 2) * (tall + sizes.gap));
		if (row * 2 + 1 < count) points.push({ x: -side, y }, { x: side, y });
		else points.push({ x: 0, y });
	}
	return points.sort((a, b) => angleOf(a) - angleOf(b));
}

/** Clockwise from straight up. */
const angleOf = ({ x, y }: Point): number => (Math.atan2(x, -y) + 2 * Math.PI) % (2 * Math.PI);

/**
 * Who takes which point of the ring. Those already there keep their order and
 * take the points that move them least; newcomers fill the points left over.
 */
function assign(ids: readonly string[], points: readonly Point[], before: Spots | null): readonly string[] {
	const old = ids.flatMap((id) => {
		const at = before?.get(id);
		return at ? [{ id, at }] : [];
	});
	if (old.length === 0) return ids;
	old.sort((a, b) => angleOf(a.at) - angleOf(b.at));
	const count = points.length;
	let best: { readonly cost: number; readonly taken: readonly number[] } = { cost: Number.POSITIVE_INFINITY, taken: [] };
	for (let turn = 0; turn < count; turn += 1) {
		// The cheapest way to seat the old ones, in order, on the points counted from `turn`.
		let row: { readonly cost: number; readonly taken: readonly number[] }[] = Array.from({ length: count + 1 }, () => ({ cost: 0, taken: [] }));
		for (const { at } of old) {
			const next: typeof row = [{ cost: Number.POSITIVE_INFINITY, taken: [] }];
			for (let i = 1; i <= count; i += 1) {
				const slot = (turn + i - 1) % count;
				const point = points[slot];
				const seated = row[i - 1];
				const skipped = next[i - 1];
				if (!point || !seated || !skipped) continue;
				const cost = seated.cost + (point.x - at.x) ** 2 + (point.y - at.y) ** 2;
				next.push(cost < skipped.cost ? { cost, taken: [...seated.taken, slot] } : skipped);
			}
			row = next;
		}
		const result = row[count];
		if (result && result.cost < best.cost) best = result;
	}
	const seats = new Map(best.taken.map((slot, index) => [slot, old[index]?.id ?? ""]));
	const newcomers = ids.filter((id) => !old.some((one) => one.id === id));
	return points.map((_, slot) => seats.get(slot) ?? newcomers.shift() ?? "").filter((id) => id !== "");
}

/** The free place nearest to where a subagent would like to be: just beyond its parent, seen from the chat. */
function placeBeyond(parent: Box, taken: readonly Box[], width: number, sizes: Sizes, before: Point | undefined): Point {
	const size = sizes.agent;
	const away = Math.hypot(parent.x, parent.y) || 1;
	const out = { x: parent.x / away, y: parent.y / away };
	const reach = Math.abs(out.x) * (size.width + sizes.gap) + Math.abs(out.y) * (heightOf(size) + sizes.gap);
	const wish = { x: parent.x + out.x * reach, y: parent.y + out.y * reach };
	const side = Math.max(0, (width - size.width) / 2);
	const clampX = (x: number): number => Math.min(side, Math.max(-side, x));
	let best: Point | null = null;
	let least = Number.POSITIVE_INFINITY;
	// A coarse search round the parent, further and further out until something is free.
	for (let radius = 1; best === null && radius < 40; radius += 1) {
		const [spanX, spanY] = [size.width * (radius + 0.5), heightOf(size) * (radius + 0.5)];
		for (let dy = -spanY; dy <= spanY; dy += STEP) {
			for (let dx = -spanX; dx <= spanX; dx += STEP) {
				const point = { x: clampX(parent.x + dx), y: parent.y + dy };
				if (taken.some((other) => overlaps({ ...point, size }, other, sizes.gap))) continue;
				const inwards = Math.max(0, away - Math.hypot(point.x, point.y));
				const moved = before ? Math.hypot(point.x - before.x, point.y - before.y) * 0.5 : 0;
				const cost = Math.hypot(point.x - wish.x, point.y - wish.y) + Math.hypot(point.x - parent.x, point.y - parent.y) * 0.5 + inwards * 2 + moved;
				if (cost < least) {
					least = cost;
					best = point;
				}
			}
		}
	}
	return best ?? { x: clampX(wish.x), y: wish.y };
}

/**
 * Arranges one chat with its agents. `room` runs from 0 (as tight as it gets)
 * to 1 (space for the paths). `before` holds where everyone stood in the
 * arrangement this one follows.
 */
export function arrangeTeam(places: readonly Place[], width: number, sizes: Sizes, room: number, before: Spots | null): Arrangement {
	const root = places.find((place) => place.parentId === null);
	if (!root) return { width, height: 0, spots: new Map() };
	const kids = (id: string): readonly Place[] => places.filter((place) => place.parentId === id);
	const ring = kids(root.id);
	const boxes = new Map<string, Box>([[root.id, { x: 0, y: 0, size: sizes.root }]]);
	const stood = before ? middlesOf(before, root.id, sizes) : null;

	const start = TIGHT + (ROOMY - TIGHT) * room;
	const between = Math.max(sizes.gap, 26 * room);
	const lone = ring.length === 1 ? besideRoot(width, sizes, room) : null;
	if (lone && ring[0]) {
		boxes.set(root.id, { x: lone.root, y: 0, size: sizes.root });
		boxes.set(ring[0].id, { x: lone.agent, y: 0, size: sizes.agent });
	} else if (ring.length > 0) {
		const beside = (width - sizes.agent.width) / 2 >= (sizes.root.width + sizes.agent.width) / 2 + between;
		const points = beside ? fitRing(ring.length, width, sizes, start, between) : columnPoints(ring.length, width, sizes, between);
		const order = points ? assign(ring.map((place) => place.id), points, stood) : [];
		points?.forEach((point, index) => boxes.set(order[index] ?? "", { ...point, size: sizes.agent }));
	}

	// Parents before their children: that is the order they are listed in.
	for (const place of places) {
		if (boxes.has(place.id)) continue;
		const parent = boxes.get(place.parentId ?? "") ?? boxes.get(root.id);
		if (!parent) continue;
		boxes.set(place.id, { ...placeBeyond(parent, [...boxes.values()], width, sizes, stood?.get(place.id)), size: sizes.agent });
	}

	const all = [...boxes.values()];
	const top = Math.min(...all.map((box) => box.y - heightOf(box.size) / 2));
	const bottom = Math.max(...all.map((box) => box.y + heightOf(box.size) / 2));
	const feet = ({ x, y, size }: Box): Point => ({ x: Math.round(width / 2 + x), y: Math.round(y - top + heightOf(size) / 2 - size.down) });
	return { width, height: Math.ceil(bottom - top), spots: new Map([...boxes].map(([id, box]) => [id, feet(box)])) };
}

/** Spots of an earlier arrangement as the middles of their boxes, seen from the chat's. */
function middlesOf(before: Spots, rootId: string, sizes: Sizes): Spots | null {
	const root = before.get(rootId);
	if (!root) return null;
	const middle = (size: Size): number => size.down - heightOf(size) / 2;
	const lift = middle(sizes.agent) - middle(sizes.root);
	return new Map([...before].filter(([id]) => id !== rootId).map(([id, { x, y }]) => [id, { x: x - root.x, y: y - root.y + lift }]));
}

/** A chat with a single agent: the two of them side by side, with the pair in the middle. */
function besideRoot(width: number, sizes: Sizes, room: number): { readonly root: number; readonly agent: number } | null {
	const free = width - sizes.root.width - sizes.agent.width;
	if (free < sizes.gap * 2) return null;
	const apart = Math.min(free, sizes.gap * 2 + 70 * room);
	const total = sizes.root.width + apart + sizes.agent.width;
	return { root: (sizes.root.width - total) / 2, agent: (total - sizes.agent.width) / 2 };
}

/** Chats that work on their own, side by side in centred rows. */
export function arrangeRow(ids: readonly string[], width: number, sizes: Sizes): Arrangement {
	const { width: box } = sizes.agent;
	const tall = heightOf(sizes.agent) + sizes.gap;
	const perRow = Math.max(1, Math.floor((width + sizes.gap) / (box + sizes.gap)));
	const apart = Math.min(box * 1.5, perRow > 1 ? (width - box) / (Math.min(perRow, ids.length) - 1 || 1) : 0);
	const rows = Math.ceil(ids.length / perRow);
	const spots = new Map<string, Point>();
	ids.forEach((id, index) => {
		const row = Math.floor(index / perRow);
		const inRow = Math.min(perRow, ids.length - row * perRow);
		spots.set(id, {
			x: Math.round(width / 2 + ((index % perRow) - (inRow - 1) / 2) * apart),
			y: Math.round(row * tall + sizes.agent.up),
		});
	});
	return { width, height: Math.max(0, rows * tall - sizes.gap), spots };
}
