import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { ATLAS } from "./atlas.ts";
import { CAST_IDS, POSES, PROPS, type Clip, type Frame } from "./cast.ts";

type Sheet = { readonly width: number; readonly height: number; readonly alphaAt: (x: number, y: number) => number };

/**
 * Reads the one kind of PNG the atlas is: 8 bit indexed colour, no interlace,
 * no row filters. Anything else fails here, which also keeps the file small:
 * an image editor that saves it as full colour would make it several times
 * bigger.
 */
function readSheet(): Sheet {
	const file = readFileSync(new URL("./cast.png", import.meta.url));
	const chunks = new Map<string, Buffer>();
	for (let at = 8; at < file.length; ) {
		const length = file.readUInt32BE(at);
		const type = file.toString("latin1", at + 4, at + 8);
		chunks.set(type, Buffer.concat([chunks.get(type) ?? Buffer.alloc(0), file.subarray(at + 8, at + 8 + length)]));
		at += 12 + length;
	}
	const part = (type: string): Buffer => {
		const found = chunks.get(type);
		if (!found) throw new Error(`cast.png has no ${type}`);
		return found;
	};
	const header = part("IHDR");
	const width = header.readUInt32BE(0);
	const height = header.readUInt32BE(4);
	expect([...header.subarray(8)], "8 bit, indexed, not interlaced").toEqual([8, 3, 0, 0, 0]);
	const alpha = part("tRNS");
	const rows = inflateSync(part("IDAT"));
	const stride = width + 1;
	expect(rows.length).toBe(stride * height);
	for (let y = 0; y < height; y += 1) expect(rows[y * stride], `row ${y} has no filter`).toBe(0);
	return { width, height, alphaAt: (x, y) => alpha[rows[y * stride + 1 + x] ?? 0] ?? 255 };
}

const sheet = readSheet();
const poses = CAST_IDS.flatMap((id) => POSES.map((pose) => ({ name: `${id} ${pose}`, cell: ATLAS.cast[id].cell, clip: ATLAS.cast[id].poses[pose] })));
const props = PROPS.map((prop) => ({ name: prop, clip: ATLAS.props[prop] }));
const clips: readonly { readonly name: string; readonly clip: Clip }[] = [...poses, ...props];

/** Calm on purpose, so they may run slower than a movement. */
const SLOW = /(think|worry|rest|zzz|question)$/;
const held = (clip: Clip): boolean => new Set(clip.frames.map(({ x, y }) => `${x},${y}`)).size === 1;

function pixels(frame: Frame): readonly number[] {
	return Array.from({ length: frame.w * frame.h }, (_, i) => sheet.alphaAt(frame.x + (i % frame.w), frame.y + Math.floor(i / frame.w)));
}

describe("the sprite atlas", () => {
	test("every character has every pose, and every prop is there", () => {
		expect(Object.keys(ATLAS.cast).sort()).toEqual([...CAST_IDS].sort());
		for (const id of CAST_IDS) expect(Object.keys(ATLAS.cast[id].poses).sort()).toEqual([...POSES].sort());
		expect(Object.keys(ATLAS.props).sort()).toEqual([...PROPS].sort());
	});

	test.each(clips)("$name: its frames lie inside the picture, are drawn, and have hard edges", ({ clip }) => {
		expect(clip.frames.length).toBeGreaterThan(0);
		for (const frame of clip.frames) {
			expect(Math.min(frame.x, frame.y)).toBeGreaterThanOrEqual(0);
			expect(frame.x + frame.w).toBeLessThanOrEqual(sheet.width);
			expect(frame.y + frame.h).toBeLessThanOrEqual(sheet.height);
			const alphas = new Set(pixels(frame));
			expect(alphas.has(255), "something is drawn").toBe(true);
			expect([...alphas].filter((alpha) => alpha !== 0 && alpha !== 255)).toEqual([]);
		}
	});

	test.each(poses)("$name: its frames fill the character's cell", ({ cell, clip }) => {
		for (const frame of clip.frames) expect([frame.w, frame.h]).toEqual([cell, cell]);
	});

	test.each(clips)("$name: moves at 8 to 12 frames a second, unless it is held or slow on purpose", ({ name, clip }) => {
		if (held(clip)) return;
		expect(clip.fps).toBeLessThanOrEqual(12);
		expect(clip.fps).toBeGreaterThanOrEqual(SLOW.test(name) ? 1 : 8);
	});

	test("frames keep a clear pixel between them, so none bleeds into the next", () => {
		const frames = [...new Map(clips.flatMap(({ clip }) => clip.frames).map((frame) => [`${frame.x},${frame.y}`, frame])).values()];
		const touching = frames.flatMap((a, i) =>
			frames.slice(i + 1).filter((b) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h),
		);
		expect(touching).toEqual([]);
	});

	test.each(CAST_IDS)("%s: its anchors sit inside the cell, head over chest over foot", (id) => {
		const { cell, core, foot, head, light } = ATLAS.cast[id];
		for (const { x, y } of [core, foot, head]) {
			expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
			expect(Math.max(x, y)).toBeLessThan(cell);
		}
		expect(head.y).toBeLessThan(core.y);
		expect(core.y).toBeLessThan(foot.y);
		expect(light).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
	});

	test.each(CAST_IDS)("%s: stands on its foot, and nothing hangs below it, in every pose that keeps the ground", (id) => {
		const { cell, foot, poses: clipOf } = ATLAS.cast[id];
		const lowest = (frame: Frame): number => Math.floor(pixels(frame).lastIndexOf(255) / cell);
		for (const pose of ["idle", "work", "rest"] as const) {
			// The orchestrator stands on a flame, which flickers by a few pixels.
			const slack = id === "orchestrator" ? 4 : 1;
			for (const frame of clipOf[pose].frames) expect(Math.abs(lowest(frame) - foot.y), pose).toBeLessThanOrEqual(slack);
		}
	});
});
