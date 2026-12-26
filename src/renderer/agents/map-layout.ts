import type { MapAgent, MapScene } from "./map-scenes.ts";

/**
 * Where everything in a scene of the live map goes, in pixels. The chat sits
 * at the bottom centre; its agents fill columns to the left and right of a
 * free channel above it, and a subagent sits above its own parent, further
 * out. Every link leaves an agent on the side that faces the centre and runs
 * down the free strip beside its column, so none crosses a box or a name.
 *
 * Positions are worked out upwards from the chat and by turns left and right,
 * so an agent that joins takes the next free place and the others stay put.
 */

export type MapBox = { readonly id: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type MapLink = {
	/** The agent at the outer end. */
	readonly id: string;
	/** Changes when the link's ends move, but not when the panel is resized: a moved link fades over, a resized one follows. */
	readonly key: string;
	/** An SVG path from the parent to the agent; both ends lie just inside their boxes. */
	readonly d: string;
	readonly length: number;
	/** Where the link meets the agent's box. */
	readonly port: { readonly x: number; readonly y: number };
};

export type MapLayout = {
	readonly width: number;
	readonly height: number;
	readonly root: MapBox;
	readonly rootLabelHeight: number;
	readonly labelHeight: number;
	readonly boxes: readonly MapBox[];
	readonly links: readonly MapLink[];
};

/** Under this width the boxes and names are drawn smaller. */
export const COMPACT_BELOW = 560;
/** Agents side by side on each side of the centre, at most. */
const MAX_PER_SIDE = 3;
const MIN_BOX = 120;
const MAX_BOX = 240;
/** A second column on each side only when every box can be this wide. */
const MIN_BOX_COLUMNS = 180;
const MAX_CHANNEL = 320;
const CHANNEL_COLUMNS = 220;
const GUTTER = 56;
const ROW_GAP = 26;
const NEST_GAP = 18;
/** How far a link reaches in under a box, so arrowheads come out from behind it. */
const INSET = 12;

type Sizes = {
	readonly perSide: number;
	readonly box: number;
	readonly channel: number;
	readonly boxHeight: number;
	readonly label: number;
	readonly rootWidth: number;
	readonly rootHeight: number;
	readonly rootLabel: number;
	readonly baseGap: number;
	readonly indent: number;
};

function sizesFor(width: number): Sizes {
	const compact = width < COMPACT_BELOW;
	let perSide = 1;
	let box = Math.min(Math.max(MIN_BOX, width * 0.34), MAX_BOX, Math.max(72, (width - 48) / 2));
	let channel = Math.min(MAX_CHANNEL, width - 2 * box);
	for (let columns = MAX_PER_SIDE; columns > 1; columns -= 1) {
		const room = (width - CHANNEL_COLUMNS - 2 * (columns - 1) * GUTTER) / (2 * columns);
		if (room < MIN_BOX_COLUMNS) continue;
		perSide = columns;
		box = Math.min(MAX_BOX, room);
		channel = CHANNEL_COLUMNS;
		break;
	}
	return compact
		? { perSide, box, channel, boxHeight: 84, label: 26, rootWidth: Math.min(width, 208), rootHeight: 88, rootLabel: 44, baseGap: 44, indent: 16 }
		: { perSide, box, channel, boxHeight: 88, label: 32, rootWidth: 300, rootHeight: 102, rootLabel: 58, baseGap: 60, indent: 44 };
}

type Point = readonly [x: number, y: number];

/** Builds an SVG path of lines and quadratic curves and measures it on the way. */
function pathFrom(start: Point): { line: (to: Point) => void; curve: (control: Point, to: Point) => void; end: () => { readonly d: string; readonly length: number } } {
	const text = ([x, y]: Point): string => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
	let at = start;
	let d = `M${text(start)}`;
	let length = 0;
	return {
		line: (to) => {
			d += ` L${text(to)}`;
			length += Math.hypot(to[0] - at[0], to[1] - at[1]);
			at = to;
		},
		curve: (control, to) => {
			d += ` Q${text(control)} ${text(to)}`;
			let last = at;
			for (let i = 1; i <= 12; i += 1) {
				const t = i / 12;
				const mix = (axis: 0 | 1): number => (1 - t) ** 2 * at[axis] + 2 * (1 - t) * t * control[axis] + t ** 2 * to[axis];
				const next: Point = [mix(0), mix(1)];
				length += Math.hypot(next[0] - last[0], next[1] - last[1]);
				last = next;
			}
			at = to;
		},
		end: () => ({ d, length }),
	};
}

/** The n-th link's place in a strip, from the boxes towards the centre: evenly apart, then bundled at the far edge. */
const laneOffset = (strip: number, first: number, step: number, index: number): number => Math.min(strip * first + index * step, strip - 8);

/**
 * While being laid out, a place is `out` (pixels from the centre line towards
 * the side) and `up` (pixels above the lowest agent), so left and right are
 * the same sum and nothing depends on how tall the scene ends up.
 */
type Placed = { readonly id: string; readonly side: -1 | 1; readonly out: number; readonly up: number; readonly width: number };
type Route = { readonly id: string; readonly key: string; readonly side: -1 | 1; readonly draw: (at: (out: number, up: number) => Point) => { readonly d: string; readonly length: number }; readonly port: readonly [out: number, up: number] };

export function layoutScene(scene: MapScene, width: number): MapLayout {
	const size = sizesFor(width);
	const placed: Placed[] = [];
	const routes: Route[] = [];
	const rootTop = -size.baseGap;
	const middleOf = (up: number): number => up + size.label + size.boxHeight / 2;

	/** Puts `agent` with its name's bottom at `up`, its own agents above it, and says how high that reaches. */
	const place = (agent: MapAgent, side: -1 | 1, out: number, up: number, boxWidth: number): number => {
		placed.push({ id: agent.node.id, side, out, up, width: boxWidth });
		const top = up + size.label + size.boxHeight;
		const indent = Math.max(6, Math.min(size.indent, boxWidth - 80));
		let next = top + NEST_GAP;
		let highest = top;
		agent.children.forEach((child, index) => {
			const childOut = out + indent;
			const middle = middleOf(next);
			// The higher child's link runs nearer the centre, so it passes outside the lower one's.
			const lane = out + indent * 0.6 - Math.min(index * 4, indent * 0.35);
			routes.push({
				id: child.node.id,
				key: `${child.node.id}:${agent.node.id}:${side}:${middle}`,
				side,
				port: [childOut, middle],
				draw: (at) => {
					const path = pathFrom(at(lane, top - INSET));
					path.line(at(lane, middle - Math.min(24, middle - top)));
					path.curve(at(lane, middle), at(childOut, middle));
					path.line(at(childOut + INSET, middle));
					return path.end();
				},
			});
			highest = place(child, side, childOut, next, boxWidth - indent);
			next = highest + ROW_GAP;
		});
		return highest;
	};

	const heights = new Map<number, number>();
	scene.agents.forEach((agent, index) => {
		const slot = index % (2 * size.perSide);
		const row = Math.floor(index / (2 * size.perSide));
		const side = slot % 2 === 0 ? -1 : 1;
		const column = Math.floor(slot / 2);
		const out = size.channel / 2 + column * (size.box + GUTTER);
		const up = heights.get(slot) ?? 0;
		const middle = middleOf(up);
		const id = agent.node.id;
		routes.push({
			id,
			key: `${id}:${side}:${column}:${middle}`,
			side,
			port: [out, middle],
			draw: column === 0 ? centreRoute(size, out, middle, row, rootTop) : gutterRoute(size, column, out, middle, row, rootTop),
		});
		heights.set(slot, place(agent, side, out, up, size.box) + ROW_GAP);
	});

	const top = Math.max(0, ...placed.map((box) => box.up + size.label + size.boxHeight));
	const centre = width / 2;
	const rootY = scene.agents.length > 0 ? top - rootTop : 0;
	return {
		width,
		height: rootY + size.rootHeight + size.rootLabel,
		root: { id: scene.root.id, x: centre - size.rootWidth / 2, y: rootY, width: size.rootWidth, height: size.rootHeight },
		rootLabelHeight: size.rootLabel,
		labelHeight: size.label,
		boxes: placed.map((box) => ({
			id: box.id,
			x: box.side === 1 ? centre + box.out : centre - box.out - box.width,
			y: top - box.up - size.label - size.boxHeight,
			width: box.width,
			height: size.boxHeight,
		})),
		links: routes.map((route) => {
			const at = (out: number, up: number): Point => [centre + route.side * out, top - up];
			const [x, y] = at(...route.port);
			return { id: route.id, key: route.key, ...route.draw(at), port: { x, y } };
		}),
	};
}

/** From the top of the chat's box up the centre channel, then over to an agent beside it. */
function centreRoute(size: Sizes, out: number, middle: number, row: number, rootTop: number): Route["draw"] {
	const half = size.channel / 2;
	const lane = Math.min(half - laneOffset(half, half < 60 ? 0.3 : 0.45, Math.max(9, half * 0.09), row), size.rootWidth / 2 - 16);
	const bend = middle - Math.min(middle - rootTop, (out - lane) * 2.2);
	return (at) => {
		const path = pathFrom(at(lane, rootTop - INSET));
		path.line(at(lane, bend));
		path.curve(at(lane, middle), at(out, middle));
		path.line(at(out + INSET, middle));
		return path.end();
	};
}

/** From the side of the chat's box, under the columns in between, then up the gutter beside the agent's own column. */
function gutterRoute(size: Sizes, column: number, out: number, middle: number, row: number, rootTop: number): Route["draw"] {
	const lane = out - laneOffset(GUTTER, 0.35, 8, row);
	const radius = Math.min(16, out - lane);
	// A column further out leaves the box lower down, and a higher row higher up, so these never cross.
	const start = rootTop - size.rootHeight * (0.35 + 0.22 * (column - 1)) + Math.min(row * 7, size.rootHeight * 0.2);
	return (at) => {
		const path = pathFrom(at(size.rootWidth / 2 - INSET, start));
		path.line(at(lane - radius, start));
		path.curve(at(lane, start), at(lane, start + radius));
		path.line(at(lane, middle - radius));
		path.curve(at(lane, middle), at(lane + radius, middle));
		path.line(at(out + INSET, middle));
		return path.end();
	};
}

/** Bebas Neue's capitals are about this wide, as a share of the font size. */
const LETTER_WIDTH = 0.42;
const MIN_LABEL = 14;

/** The font size a model's name is written in: as large as asked, less when it would not fit the box. */
export function labelSize(text: string, width: number, largest: number): number {
	return Math.max(MIN_LABEL, Math.min(largest, Math.floor(width / (Math.max(1, text.length) * LETTER_WIDTH))));
}

/** Arrowheads sit about this far apart; a long link stretches them out rather than adding more. */
const ARROW_SPACING = 30;
const MAX_ARROWS = 10;

/** How many arrowheads a link carries and the share of it (in percent) between two of them. */
export function arrowsFor(length: number): { readonly count: number; readonly step: number } {
	const count = Math.min(MAX_ARROWS, Math.max(2, Math.round(length / ARROW_SPACING)));
	return { count, step: 100 / count };
}
