import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Vector3, type PerspectiveCamera } from "three";
import { mix, smooth } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { ORBITS, opening, trailAt, trailDelay, widthAt } from "./path.ts";

const FLIGHT_WIDTH = 1.05;
const ORBIT_WIDTH = 0.5;
const TRACE_WIDTH = 0.5;
const SEGMENTS = 256;

// Keep the same depth and banking in portrait, just shorten the lateral excursion.
export function fitSweep(p: Vector3, camera: PerspectiveCamera, time: number): Vector3 {
	const fit = mix(Math.min(1, camera.aspect / camera.zoom / 1.13), 1, smooth(time, 1.37, C.orbit));
	p.x = mix(camera.position.x, p.x, fit);
	return p;
}

/**
 * Flat bands of glass, one per arc, in a single draw. Each has a real width
 * direction in space, so it narrows and shows its edge as it turns; the vertex
 * shader keeps an edge-on band from getting thinner than a line.
 */
export class Ribbon extends BufferGeometry {
	readonly #steps: number;
	readonly #points: Vector3[];
	readonly #centres: BufferAttribute;
	readonly #tangents: BufferAttribute;
	readonly #widths: BufferAttribute;
	readonly #tangent = new Vector3();
	readonly #width = new Vector3();
	readonly #normal = new Vector3();

	constructor(detail: number) {
		super();
		this.#steps = Math.round(SEGMENTS * detail);
		this.#points = Array.from({ length: this.#steps + 1 }, () => new Vector3());
		const count = 2 * this.#points.length * ORBITS;
		this.#centres = new BufferAttribute(new Float32Array(3 * count), 3).setUsage(DynamicDrawUsage);
		this.#tangents = new BufferAttribute(new Float32Array(3 * count), 3).setUsage(DynamicDrawUsage);
		// The band's half width as a vector, and how visible it is there.
		this.#widths = new BufferAttribute(new Float32Array(4 * count), 4).setUsage(DynamicDrawUsage);
		const uv = new BufferAttribute(new Float32Array(2 * count), 2);
		const indices: number[] = [];
		for (let i = 0; i < count; i += 2) {
			const j = (i / 2) % this.#points.length;
			uv.setXY(i, j / this.#steps, -1);
			uv.setXY(i + 1, j / this.#steps, 1);
			if (j < this.#steps) indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
		}
		this.setIndex(indices);
		this.setAttribute("position", this.#centres);
		this.setAttribute("tangent3", this.#tangents);
		this.setAttribute("halfWidth", this.#widths);
		this.setAttribute("uv", uv);
	}

	update(t: number, camera: PerspectiveCamera): void {
		const strands = t <= C.orbit ? 1 : ORBITS;
		const open = opening(t);
		const split = smooth(t, C.orbit + 0.02, 1.95);
		const delay = trailDelay(t);
		const [tangent, width, normal] = [this.#tangent, this.#width, this.#normal];
		let i = 0;
		for (let strand = 0; strand < strands; strand++) {
			for (let j = 0; j <= this.#steps; j++) {
				const u = j / this.#steps;
				const p = trailAt(this.#points[j]!, t, strand, u);
				if (strand === 0) fitSweep(p, camera, t - u * delay);
			}
			for (let j = 0; j <= this.#steps; j++, i += 2) {
				const u = j / this.#steps;
				const drawn = t - u * delay;
				const p = this.#points[j]!;
				tangent.subVectors(this.#points[Math.max(0, j - 1)]!, this.#points[Math.min(this.#steps, j + 1)]!);
				if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0);
				tangent.normalize();
				const twist = widthAt(width, t, strand, u);
				width.addScaledVector(tangent, -width.dot(tangent)).normalize();
				normal.crossVectors(tangent, width);
				width.multiplyScalar(Math.cos(twist)).addScaledVector(normal, Math.sin(twist));
				const band = mix(mix(FLIGHT_WIDTH, ORBIT_WIDTH, strand === 0 ? smooth(drawn, 1.2, 1.7) : 1), TRACE_WIDTH, open);
				// Between orbit and hexagon the bands are little more than light.
				const thin = 1 - 0.72 * Math.sin(Math.PI * open);
				const taper = thin * mix(smooth(u, -0.08, 0.16) * (1 - smooth(u, 0.4, 1.02)), 1, open);
				const seen = (strand === 0 ? 1 : split) * mix(1 - smooth(u, 0.55, 1), 1, open);
				for (let k = i; k <= i + 1; k++) {
					this.#centres.setXYZ(k, p.x, p.y, p.z);
					this.#tangents.setXYZ(k, tangent.x, tangent.y, tangent.z);
					this.#widths.setXYZW(k, width.x * band * taper * 0.5, width.y * band * taper * 0.5, width.z * band * taper * 0.5, seen);
				}
			}
		}
		this.setDrawRange(0, strands * this.#steps * 6);
		this.#centres.needsUpdate = this.#tangents.needsUpdate = this.#widths.needsUpdate = true;
	}
}
