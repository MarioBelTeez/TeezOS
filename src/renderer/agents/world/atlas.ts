import type { Atlas, Clip } from "./cast.ts";

/**
 * Where every drawing in `cast.png` sits. The picture is packed by a
 * script someone runs, not by the build, so these numbers and the PNG only
 * ever change together; `atlas.test.ts` holds them to each other.
 *
 * All poses of a character are drawn on the same centre and baseline inside
 * its cell, so changing pose never makes the body jump. A cheer leaves the
 * ground and a worry sags on purpose. The hover up and down is not drawn: the
 * engine adds it.
 */

/**
 * One clip, from the top left corners of its frames. A corner that repeats is
 * a frame that is held: a leaf twitches now and then, not all the time, and
 * the rate can stay at one that suits the movement itself.
 */
function clip(size: number | readonly [number, number], fps: number, loop: boolean, corners: readonly (readonly [number, number])[]): Clip {
	const [w, h] = typeof size === "number" ? [size, size] : size;
	return { frames: corners.map(([x, y]) => ({ x, y, w, h })), fps, loop };
}

/**
 * `think`, `worry` and `rest` run under 8 frames a second on purpose: they are
 * moods, and a quick one reads as a tremble.
 */
export const ATLAS: Atlas = {
	cast: {
		orchestrator: {
			cell: 64,
			poses: {
				idle: clip(64, 8, true, [[0, 0], [65, 0], [0, 0], [130, 0], [195, 0], [65, 0]]),
				blink: clip(64, 12, false, [[260, 0], [325, 0], [260, 0]]),
				think: clip(64, 4, true, [[390, 0], [455, 0], [520, 0], [585, 0]]),
				work: clip(64, 8, true, [[650, 0], [715, 0], [0, 65], [65, 65]]),
				send: clip(64, 10, false, [[130, 65], [195, 65], [260, 65]]),
				cheer: clip(64, 8, true, [[325, 65], [390, 65], [455, 65], [520, 65]]),
				worry: clip(64, 3, true, [[585, 65], [650, 65]]),
				rest: clip(64, 2, true, [[715, 65], [0, 130]]),
			},
			core: { x: 32, y: 45 },
			foot: { x: 32, y: 62 },
			head: { x: 32, y: 2 },
			light: "40 250 253",
		},
		ember: {
			cell: 48,
			poses: {
				idle: clip(48, 8, true, [[65, 130], [65, 130], [65, 130], [114, 130], [163, 130], [163, 130], [163, 130], [114, 130], [65, 130], [65, 130], [212, 130], [212, 130]]),
				blink: clip(48, 12, false, [[261, 130], [310, 130], [261, 130]]),
				think: clip(48, 3, true, [[359, 130], [408, 130], [457, 130], [408, 130]]),
				work: clip(48, 8, true, [[506, 130], [555, 130], [604, 130], [653, 130]]),
				send: clip(48, 10, false, [[702, 130], [0, 195], [49, 195]]),
				cheer: clip(48, 8, true, [[98, 195], [147, 195], [196, 195], [245, 195]]),
				worry: clip(48, 3, true, [[294, 195], [343, 195]]),
				rest: clip(48, 2, true, [[392, 195], [310, 130]]),
			},
			core: { x: 23, y: 36 },
			foot: { x: 24, y: 45 },
			head: { x: 24, y: 8 },
			light: "251 159 62",
		},
		astra: {
			cell: 48,
			poses: {
				idle: clip(48, 8, true, [[441, 195], [441, 195], [490, 195], [490, 195], [539, 195], [539, 195], [588, 195], [588, 195], [441, 195], [441, 195], [637, 195], [637, 195]]),
				blink: clip(48, 12, false, [[686, 195], [0, 244], [686, 195]]),
				think: clip(48, 3, true, [[49, 244], [98, 244], [147, 244], [98, 244]]),
				work: clip(48, 8, true, [[196, 244], [245, 244], [294, 244], [343, 244]]),
				send: clip(48, 10, false, [[392, 244], [441, 244], [490, 244]]),
				cheer: clip(48, 8, true, [[539, 244], [588, 244], [637, 244], [686, 244]]),
				worry: clip(48, 3, true, [[0, 293], [49, 293]]),
				rest: clip(48, 2, true, [[98, 293], [0, 244]]),
			},
			core: { x: 23, y: 32 },
			foot: { x: 22, y: 45 },
			head: { x: 25, y: 3 },
			light: "155 177 250",
		},
		prism: {
			cell: 48,
			poses: {
				idle: clip(48, 8, true, [[147, 293], [147, 293], [147, 293], [147, 293], [147, 293], [196, 293], [245, 293], [294, 293], [343, 293], [392, 293], [147, 293], [147, 293]]),
				blink: clip(48, 12, false, [[441, 293], [490, 293], [441, 293]]),
				think: clip(48, 3, true, [[539, 293], [588, 293], [637, 293], [588, 293]]),
				work: clip(48, 8, true, [[686, 293], [0, 342], [49, 342], [98, 342]]),
				send: clip(48, 10, false, [[147, 342], [196, 342], [245, 342]]),
				cheer: clip(48, 8, true, [[294, 342], [343, 342], [392, 342], [441, 342]]),
				worry: clip(48, 3, true, [[490, 342], [539, 342]]),
				rest: clip(48, 2, true, [[588, 342], [490, 293]]),
			},
			core: { x: 23, y: 34 },
			foot: { x: 24, y: 45 },
			head: { x: 24, y: 4 },
			light: "183 160 250",
		},
		sprocket: {
			cell: 48,
			poses: {
				idle: clip(48, 8, true, [[637, 342], [637, 342], [637, 342], [637, 342], [686, 342], [686, 342], [637, 342], [637, 342], [49, 391], [49, 391], [0, 391], [0, 391]]),
				blink: clip(48, 12, false, [[98, 391], [147, 391], [98, 391]]),
				think: clip(48, 3, true, [[196, 391], [245, 391], [294, 391], [245, 391]]),
				work: clip(48, 8, true, [[343, 391], [392, 391], [441, 391], [490, 391]]),
				send: clip(48, 10, false, [[539, 391], [588, 391], [637, 391]]),
				cheer: clip(48, 8, true, [[686, 391], [0, 440], [49, 440], [98, 440]]),
				worry: clip(48, 3, true, [[147, 440], [196, 440]]),
				rest: clip(48, 2, true, [[245, 440], [294, 440]]),
			},
			core: { x: 23, y: 35 },
			foot: { x: 24, y: 45 },
			head: { x: 23, y: 7 },
			light: "150 245 60",
		},
		pip: {
			cell: 48,
			poses: {
				idle: clip(48, 8, true, [[343, 440], [343, 440], [343, 440], [343, 440], [392, 440], [441, 440], [392, 440], [343, 440], [343, 440], [343, 440], [490, 440], [343, 440]]),
				blink: clip(48, 12, false, [[539, 440], [588, 440], [539, 440]]),
				think: clip(48, 3, true, [[637, 440], [686, 440], [0, 489], [686, 440]]),
				work: clip(48, 8, true, [[49, 489], [98, 489], [147, 489], [196, 489]]),
				send: clip(48, 10, false, [[245, 489], [294, 489], [343, 489]]),
				cheer: clip(48, 8, true, [[392, 489], [441, 489], [490, 489], [539, 489]]),
				worry: clip(48, 3, true, [[588, 489], [637, 489]]),
				rest: clip(48, 2, true, [[686, 489], [588, 440]]),
			},
			core: { x: 23, y: 35 },
			foot: { x: 23, y: 45 },
			head: { x: 24, y: 7 },
			light: "214 160 235",
		},
	},
	props: {
		instruction: clip([12, 12], 8, true, [[80, 538], [93, 538], [106, 538], [93, 538]]),
		document: clip([11, 13], 8, true, [[0, 538], [0, 538], [0, 538], [0, 538], [0, 538], [0, 538], [12, 538], [0, 538]]),
		picture: clip([14, 12], 8, false, [[119, 538]]),
		gear: clip([13, 13], 8, true, [[24, 538], [38, 538], [52, 538], [66, 538]]),
		sparkle: clip([9, 9], 10, true, [[154, 538], [164, 538], [174, 538], [184, 538]]),
		shard: clip([8, 8], 8, true, [[233, 538], [242, 538], [251, 538], [242, 538]]),
		dust: clip([12, 9], 10, false, [[194, 538], [207, 538], [220, 538]]),
		zzz: clip([14, 14], 3, true, [[735, 489], [750, 489], [765, 489], [765, 489]]),
		question: clip([9, 12], 3, true, [[134, 538], [144, 538]]),
	},
};
