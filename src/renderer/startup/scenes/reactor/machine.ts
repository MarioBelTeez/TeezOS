import { BufferAttribute, BufferGeometry, Color, ShapeUtils, Vector2 } from "three";

const TAU = Math.PI * 2;
const FLAT = 6.6;
const BORE_FRAMES = 6;
const BORE_STEP = 1.75;
const TITANIUM = 0x8e8a8c;
const ANODIZED = 0x141114;
const PLATE = [TITANIUM, 0.32, 0.86] as const;
const LIP = [0xaaa5a4, 0.215, 0.91] as const;
const STEEL = [0x514d50, 0.34, 0.83] as const;
const BLACK = [ANODIZED, 0.45, 0.65] as const;
const DULL = [0x343134, 0.4, 0.82] as const;
const WELL = [0x0e0c0e, 0.56, 0.52, 0, 0.31] as const;
const GLASS = [0x200a0f, 0.18, 0.38, 1] as const;
const EDGE = [0x270c12, 0.23, 0.48, 0.38] as const;

type Finish = readonly [color: number, rough: number, metal: number, light?: number, occlusion?: number];
// Each point names the finish of the cut leading to the next point.
type Section = readonly [radius: number, z: number, finish: Finish][];
type Cut = {
	angle: number;
	width: number;
	steps: number;
	z: number;
	bevel: number;
	flat?: number;
	skew?: number;
	hub?: number;
	axis?: number;
	arm?: number;
};

// Sweep a lathe tool path, keeping normals continuous around the cut but sharp
// between cuts. All the parts on one spindle share a single indexed mesh.
class Lathe {
	readonly #position: number[] = [];
	readonly #color: number[] = [];
	readonly #surface: number[] = [];
	readonly #slide: number[] = [];
	readonly #index: number[] = [];
	readonly #paint = new Color();

	cut(path: Section, cut: Cut): void {
		const { angle, width, steps, z, bevel, flat, hub = 0, skew = 0, arm = 0 } = cut;
		const dx = Math.cos(angle), dy = Math.sin(angle);
		const axis = cut.axis ?? angle;
		const radius = path[0]![0];
		const lip = bevel / radius;
		const vertex = (i: number, a: number, drop: number, finish: Finish) => {
			const [r, h] = path[i]!;
			// The first lands follow the flat. The outside register stays circular.
			const d = flat !== undefined && r < 7.1 ? r / Math.cos(a - flat) : r;
			const theta = a + (r - radius) * skew;
			this.#position.push(hub * dx + d * Math.cos(theta), hub * dy + d * Math.sin(theta), z + h - drop);
			this.#paint.setHex(finish[0]);
			this.#color.push(this.#paint.r, this.#paint.g, this.#paint.b);
			this.#surface.push(finish[1], finish[2], finish[3] ?? 0, finish[4] ?? 1);
			this.#slide.push(Math.cos(axis), Math.sin(axis), arm);
			return this.#position.length / 3 - 1;
		};

		const lo = angle - width / 2, hi = angle + width / 2;
		for (let i = 0; i < path.length; i++) {
			const j = (i + 1) % path.length;
			const finish = path[i]![2];
			const band = (from: number, to: number, start: number, end: number, n: number) => {
				for (let s = 0; s <= n; s++) {
					const a = from + (to - from) * s / n;
					const drop = start + (end - start) * s / n;
					const k = vertex(i, a, drop, finish);
					vertex(j, a, drop, finish);
					if (s > 0) this.#index.push(k - 2, k - 1, k, k, k - 1, k + 1);
				}
			};
			band(lo + lip, hi - lip, 0, 0, steps);
			if (bevel) {
				band(lo, lo + lip, bevel, 0, 1);
				band(hi - lip, hi, 0, bevel, 1);
			}
		}
		if (width === TAU) return;
		const triangles = ShapeUtils.triangulateShape(path.map(([r, h]) => new Vector2(r, h)), []);
		const base = this.#position.length / 3;
		for (let i = 0; i < path.length; i++) {
			vertex(i, lo, bevel, BLACK);
			vertex(i, hi, bevel, BLACK);
		}
		for (const [a, b, c] of triangles) {
			const x = base + 2 * a!, y = base + 2 * b!, z = base + 2 * c!;
			this.#index.push(x, y, z, x + 1, z + 1, y + 1);
		}
	}

	finish(): BufferGeometry {
		const g = new BufferGeometry();
		g.setAttribute("position", new BufferAttribute(new Float32Array(this.#position), 3));
		g.setAttribute("color", new BufferAttribute(new Float32Array(this.#color), 3));
		g.setAttribute("surface", new BufferAttribute(new Float32Array(this.#surface), 4));
		g.setAttribute("slide", new BufferAttribute(new Float32Array(this.#slide), 3));
		g.setIndex(this.#index);
		g.computeVertexNormals();
		return g;
	}
}

const SHOULDER: Section = [
	[11.13, -1.47, BLACK], [11.13, -0.25, STEEL], [11.22, -0.09, LIP], [11.3, -0.045, STEEL],
	[11.4, -0.045, BLACK], [11.45, -0.155, EDGE], [11.48, -0.125, GLASS], [11.62, -0.125, EDGE],
	[11.65, -0.155, BLACK], [11.71, -0.045, LIP], [11.8, 0, PLATE], [12.68, -0.022, STEEL],
	[12.73, -0.08, BLACK], [12.79, -0.08, LIP], [12.84, -0.029, PLATE], [12.98, -0.029, LIP],
	[13.08, -0.14, STEEL], [13.08, -1.47, WELL],
];
const CARRIER: Section = [
	[9.43, -1.18, BLACK], [9.43, -0.09, STEEL], [9.52, 0, BLACK], [9.73, 0, STEEL],
	[9.81, -0.09, BLACK], [9.81, -0.205, WELL], [10.41, -0.205, BLACK], [10.41, -0.09, STEEL],
	[10.48, 0, BLACK], [10.59, 0, STEEL], [10.64, -0.105, GLASS], [10.76, -0.105, BLACK],
	[10.8, -0.04, PLATE], [10.9, -0.04, STEEL], [10.96, -0.12, BLACK], [10.96, -1.18, WELL],
];
const TOOTH: Section = [
	[8.53, -0.8, BLACK], [8.53, -0.18, LIP], [8.64, -0.04, STEEL], [8.93, 0, PLATE],
	[9, -0.07, WELL], [9, -0.16, GLASS], [9.12, -0.16, STEEL], [9.18, -0.06, LIP],
	[9.25, -0.15, BLACK], [9.25, -0.8, WELL],
];
const BEZEL: Section = [
	[FLAT, -1.56, BLACK], [FLAT, -0.72, STEEL], [FLAT + 0.08, -0.48, PLATE],
	[FLAT + 0.26, -0.15, LIP], [FLAT + 0.34, -0.07, BLACK], [FLAT + 0.39, -0.17, GLASS],
	[FLAT + 0.49, -0.17, STEEL], [8.22, -0.03, LIP], [8.29, 0, STEEL],
	[8.37, -0.1, BLACK], [8.37, -1.56, WELL],
];
// The wall the machine is set in: past the edge of every screen, darker as it goes.
const WALL: Section = [
	[13.32, -2, BLACK], [13.32, -0.3, STEEL], [13.42, -0.18, BLACK], [14.5, -0.18, BLACK],
	[14.56, -0.3, EDGE], [14.6, -0.27, GLASS], [14.7, -0.27, EDGE], [14.74, -0.3, BLACK],
	[14.8, -0.12, STEEL], [14.92, 0, DULL], [17.3, 0, STEEL], [17.42, -0.12, BLACK], [17.42, -2, WELL],
];
const PANEL: Section = [
	[17.6, -2, BLACK], [17.6, -0.12, STEEL], [17.74, 0, BLACK], [20.9, 0, STEEL],
	[21, -0.13, WELL], [21.16, -0.13, STEEL], [21.26, 0, DULL], [31, 0, BLACK], [31, -2, WELL],
];
const SOCKET: Section = [
	[0.067, 0.005, WELL], [0.067, 0.095, STEEL], [0.102, 0.116, PLATE], [0.174, 0.116, LIP],
	[0.21, 0.078, BLACK], [0.21, 0, WELL],
];
const JAW: Section = [
	[6.84, 0, BLACK], [6.84, 0.2, LIP], [7.03, 0.37, PLATE], [7.44, 0.37, STEEL],
	[7.54, 0.29, BLACK], [8.11, 0.29, STEEL], [8.21, 0.41, BLACK], [10.91, 0.41, STEEL],
	[11.12, 0.24, BLACK], [11.12, 0, WELL],
];
const PISTON: Section = [
	[8.35, 0, STEEL], [8.49, 0.13, PLATE], [10.12, 0.13, LIP], [10.22, 0.04, BLACK],
	[10.74, 0.04, STEEL], [10.8, 0, WELL],
];
const FILAMENT: Section = [[7.62, -0.26, BLACK], [7.62, -0.18, EDGE], [7.69, -0.15, GLASS],
	[8.35, -0.15, GLASS], [8.49, 0.04, GLASS], [10.02, 0.04, EDGE], [10.09, 0, WELL]];

export function ringGeometry(i: number, detail: number): BufferGeometry {
	const lathe = new Lathe();
	const resolution = 205 + 265 * detail;
	const steps = (width: number) => Math.ceil(width * resolution / TAU);
	if (i === 3) {
		for (let k = 0; k < 6; k++) {
			const flat = k * TAU / 6;
			for (const side of [-1, 0, 1]) {
				const width = (side ? 0.19 : 0.62) * TAU / 6 - 0.013;
				lathe.cut(BEZEL, { flat, angle: flat + side * 0.405 * TAU / 6, width, steps: steps(width), z: -0.12, bevel: 0.047 });
			}
		}
	} else if (i === 2) {
		const count = 6 * Math.round(8 + detail * 7);
		const pitch = TAU / count;
		let start = -0.775 * pitch;
		for (let k = 0; k < count; k++) {
			// One long land per six keeps the spin legible at one tooth per frame.
			const length = pitch * (k % 6 === 0 ? 1.55 : 0.89);
			const width = length - 0.012;
			lathe.cut(TOOTH, { angle: start + length / 2, width, steps: steps(width), z: -0.56, bevel: 0.061, skew: 0.022 });
			start += length;
		}
	} else {
		const pairs = i ? 6 : 5;
		const pitch = TAU / pairs;
		const split = i ? 0.69 : 0.76;
		for (let k = 0; k < pairs; k++) {
			for (const short of [false, true]) {
				const width = pitch * (short ? 1 - split : split) - 0.011;
				const angle = pitch * (k + (short ? 0.5 : 0)) + (i ? 0 : 0.19);
				lathe.cut(i ? CARRIER : SHOULDER, {
					angle, width, steps: steps(width), bevel: 0.067, z: i ? -0.38 : -0.74, skew: i ? 0 : -0.021,
				});
				if (i) {
					// Keep the heads on their plate's slide axis while the gap opens.
					for (const side of short ? [0] : [-1, 1]) {
						const a = angle + side * (width / 2 - 0.055);
						lathe.cut(SOCKET, { angle: a, axis: angle, width: TAU, steps: 6, hub: 10.11, z: -0.583, bevel: 0 });
					}
				}
			}
		}
	}
	return lathe.finish();
}

export function wallGeometry(detail: number): BufferGeometry {
	const lathe = new Lathe();
	const resolution = 150 + 150 * detail;
	for (let k = 0; k < 12; k++) {
		const short = k % 2 === 1;
		const pitch = TAU / 6;
		const width = pitch * (short ? 0.34 : 0.66) - 0.01;
		const angle = pitch * (Math.floor(k / 2) + (short ? 0.5 : 0));
		const steps = Math.ceil(width * resolution / TAU);
		lathe.cut(WALL, { angle, width, steps, z: -1.25, bevel: 0.09 });
		// The outer panels' gaps fall between the inner ones.
		lathe.cut(PANEL, { angle: angle + pitch * 0.25, width: width + 0.002, steps, z: short ? -1.75 : -1.5, bevel: 0.12 });
		if (!short) {
			for (const side of [-1, 1]) lathe.cut(SOCKET, { angle: angle + side * (width / 2 - 0.045), axis: angle, width: TAU, steps: 6, hub: 13.96, z: -1.45, bevel: 0 });
		}
	}
	return lathe.finish();
}

/** Behind the opening: six-sided frames, each smaller and deeper than the last, down to the source. */
export function boreGeometry(): BufferGeometry {
	const lathe = new Lathe();
	for (let k = 0; k < BORE_FRAMES; k++) {
		const inner = 5.75 - k * 0.82;
		const frame: Section = [
			[inner, -1.1, BLACK], [inner, -0.2, EDGE], [inner + 0.05, -0.12, GLASS], [inner + 0.12, -0.12, STEEL],
			[inner + 0.2, 0, k % 2 ? STEEL : BLACK], [inner + 0.62, 0, STEEL], [inner + 0.72, -0.12, BLACK],
			[inner + 1.25, -0.12, BLACK], [inner + 1.25, -1.1, WELL],
		];
		for (let side = 0; side < 6; side++) {
			const flat = side * TAU / 6;
			lathe.cut(frame, { flat, angle: flat, width: TAU / 6 - 0.008, steps: 6, z: -2 - k * BORE_STEP, bevel: 0.03 });
		}
	}
	return lathe.finish();
}

export function armGeometry(): BufferGeometry {
	const lathe = new Lathe();
	for (let arm = 0; arm < 6; arm++) {
		const base = { angle: arm * TAU / 6, arm, steps: 6 };
		lathe.cut(JAW, { ...base, width: 0.115, z: 0.17, bevel: 0.072 });
		lathe.cut(PISTON, { ...base, width: 0.082, z: 0.579, bevel: 0.051 });
		lathe.cut(FILAMENT, { ...base, width: 0.019, z: 0.709, bevel: 0.018 });
		lathe.cut(SOCKET, { ...base, width: TAU, hub: 10.47, z: 0.618, bevel: 0 });
	}
	return lathe.finish();
}
