import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Triangle, type BufferGeometry } from "three";
import { seededRandom } from "../../timeline.ts";
import { arrival, OUTER_RADIUS } from "./motion.ts";

const COUNT = 110000;
const ESCAPE = 0.08;
const PALE = 0.05;
const SEED = 0x51a9c3;
const TAU = Math.PI * 2;
const ARM_FOCUS = 0.87;
const ORBIT_RATE = 145;
const SOFTENING = 5.1;

export const escapeCount = (detail: number): number => Math.round(COUNT * detail * ESCAPE);

export function particleGeometry(faces: BufferGeometry, detail: number): InstancedBufferGeometry {
	const random = seededRandom(SEED);
	const count = Math.round(COUNT * detail);
	const loose = escapeCount(detail);
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(new Float32Array([
		-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
	]), 3));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	geometry.instanceCount = count;
	function attribute(name: string): Float32Array {
		const data = new Float32Array(4 * count);
		geometry.setAttribute(name, new InstancedBufferAttribute(data, 4));
		return data;
	}
	const field = attribute("field"), orbit = attribute("orbit"), launch = attribute("launch");
	const goal = attribute("goal"), ink = attribute("ink");

	// Inverting the area CDF in order costs one walk over the triangles. Keep
	// the escapees at the front so we can shorten the draw after solidification.
	const p = faces.getAttribute("position"), c = faces.getAttribute("color"), piece = faces.getAttribute("piece");
	const triangle = new Triangle();
	const cumulative = new Float64Array(p.count / 3);
	let total = 0;
	for (let j = 0; j < p.count; j += 3) {
		total += triangle.setFromAttributeAndIndices(p, j, j + 1, j + 2).getArea();
		cumulative[j / 3] = total;
	}
	let j = 0;
	for (let i = 0; i < count; i++) {
		const k = 4 * i;
		// Two superposed folds in angular coordinates leave long, interrupted filaments.
		const z = 30 - 90 * random();
		const u = 2 * random() - 1, v = 2 * random() - 1;
		const x = u + 0.108 * Math.sin(8 * u + 3 * v + 0.7 * Math.sin(6 * v) + 0.036 * z);
		const y = v + 0.085 * Math.sin(10 * v - 4 * x + Math.sin(5 * x + 0.04 * z));
		const depth = (46 - z) * 0.315;
		field[k] = 2.12 * x * depth;
		field[k + 1] = y * depth;
		field[k + 2] = z;
		const angle = Math.atan2(y, 2.12 * x);
		field[k + 3] = angle;

		const radial = 0.64 * Math.sqrt(x * x + y * y) + 0.23 * random();
		const fraction = radial < 0.82 ? radial : 0.82 + 0.18 * (1 - Math.exp((0.82 - radial) / 0.18));
		// Instance zero is at rest before it takes over the unresolved core.
		const r = i === 0 ? 0.95 : 0.95 + (OUTER_RADIUS - 0.95) * fraction ** 1.48;
		const offset = angle + 0.171 * r + 0.19 * Math.sin(0.89 * r);
		const arm = Math.round(offset / Math.PI);
		const scatter = random() + random() - 1;
		orbit[k] = r;
		orbit[k + 1] = (Math.PI * arm - offset) * ARM_FOCUS * (1 - random() ** 4)
			+ scatter * (arm % 2 ? 0.42 : 0.23);
		orbit[k + 2] = ORBIT_RATE / (r * r + SOFTENING * SOFTENING) ** 0.75;
		orbit[k + 3] = (random() + random() - 1) * (0.48 + 0.057 * r) * (1 + 3 * random() ** 8);

		// Loose ones leave sideways: none may end up in front of the logo.
		const azimuth = TAU * random(), latitude = (2 * random() - 1) * (i < loose ? 0.72 : 1);
		const travel = i < loose ? 15 + 14 * random() : 9 + 10 * random();
		const planar = travel * Math.sqrt(1 - latitude * latitude);
		launch[k] = planar * Math.cos(azimuth);
		launch[k + 1] = planar * Math.sin(azimuth);
		launch[k + 2] = travel * latitude;
		launch[k + 3] = random() ** 6;
		// Whole part: one of the pale ones. Fraction: how early it lands.
		ink[k + 3] = (random() < PALE ? 1 : 0) + 0.999 * random() ** 1.4;
		if (i < loose) {
			goal[k + 3] = -1;
			continue;
		}
		const area = total * (i - loose + 0.5) / (count - loose);
		while (cumulative[j / 3]! < area) j += 3;
		const s = Math.sqrt(random()), a = 1 - s, b = s * random(), d = s - b;
		for (let axis = 0; axis < 3; axis++) {
			goal[k + axis] = a * p.getComponent(j, axis) + b * p.getComponent(j + 1, axis) + d * p.getComponent(j + 2, axis);
			ink[k + axis] = a * c.getComponent(j, axis) + b * c.getComponent(j + 1, axis) + d * c.getComponent(j + 2, axis);
		}
		goal[k + 3] = arrival(piece.getX(j), goal[k]!, goal[k + 1]!);
	}
	return geometry;
}
