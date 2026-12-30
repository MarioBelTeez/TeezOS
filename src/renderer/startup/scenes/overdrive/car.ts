import {
	BufferAttribute, BufferGeometry, CatmullRomCurve3, CylinderGeometry, Quaternion, SphereGeometry,
	TubeGeometry, Vector3, type Scene,
} from "three";
import { Parts } from "./parts.ts";
import { mesh, studio, type Uniforms } from "./studio.ts";

const WHEELBASE = 1.88, FRONT_OFFSET = 0.475;
const STEER = 0.84, RIM_GAIN = 1.7, PAINT = 0.76;
const BODY = 0, CARBON = 1, RUBBER = 2, ALLOY = 3, WHITE = 4, VISOR = 5, LIGHT = 6;
type Point = [number, number, number];
type Section = [x: number, y: number, z: number, widthRadius: number, heightRadius: number];

// +X points down the nose, origin under the rear axle. Signed powers
// give a rounded shoulder without flattening the crown of the section.
function loft(rows: Section[], power = 0.7, sides = 16): BufferGeometry {
	const positions: number[] = [], indices: number[] = [];
	const shape = (a: number) => Math.sign(a) * Math.abs(a) ** power;
	for (const [x, y, z, w, h] of rows) {
		const start = positions.length / 3;
		for (let i = 0; i < sides; i++) {
			const a = i * 2 * Math.PI / sides;
			positions.push(x, y + w * shape(Math.cos(a)), z + h * shape(Math.sin(a)));
			if (start === 0) continue;
			const j = start + i, k = start + (i + 1) % sides;
			indices.push(j - sides, k - sides, j, j, k - sides, k);
		}
	}
	// Split the caps so their normals never bleed into the skins.
	for (const end of [0, rows.length - 1]) {
		const [x, y, z] = rows[end]!;
		const base = positions.length / 3;
		positions.push(x, y, z);
		for (let i = 0; i < sides; i++) {
			const k = (end * sides + i) * 3;
			positions.push(positions[k]!, positions[k + 1]!, positions[k + 2]!);
			const j = base + 1 + i, next = base + 1 + (i + 1) % sides;
			if (end) indices.push(base, j, next);
			else indices.push(base, next, j);
		}
	}
	const g = new BufferGeometry();
	g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
	g.setIndex(indices);
	g.computeVertexNormals();
	return g;
}

export function carGeometry(): BufferGeometry {
	const parts = new Parts();
	function strut(a: Point, b: Point, r: number, kind = CARBON) {
		const start = new Vector3(...a), end = new Vector3(...b);
		const shaft = new CylinderGeometry(r, r, start.distanceTo(end), 8);
		const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), end.clone().sub(start).normalize());
		shaft.applyQuaternion(q).translate(...start.lerp(end, 0.5).toArray());
		parts.add(shaft, kind);
	}
	function ball(x: number, y: number, z: number, a: number, b: number, c: number, kind: number) {
		parts.add(new SphereGeometry(1, 16, 10).scale(a, b, c).translate(x, y, z), kind);
	}
	function pipe(points: Point[], radius: number, kind: number) {
		const curve = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
		parts.add(new TubeGeometry(curve, 20, radius, 8, false), kind);
	}
	function wing(x: number, z: number, span: number, chord: number, sweep: number, kind: number) {
		const rows: Section[] = [];
		for (const k of [-1, -0.97, -0.76, -0.48, -0.18, 0, 0.18, 0.48, 0.76, 0.97, 1]) {
			const tip = Math.abs(k), bevel = tip === 1 ? 0.8 : 1;
			rows.push([span * k, sweep * k * k, z + 0.027 * k * k,
				chord * bevel * (1 - tip * 0.14), 0.016 * bevel]);
		}
		parts.add(loft(rows, 0.64, 12).rotateZ(Math.PI / 2).translate(x, 0, 0), kind);
	}
	function wheel(front: boolean, side: number) {
		const x = front ? WHEELBASE : 0, y = side * (front ? FRONT_OFFSET : 0.46);
		const w = front ? 0.093 : 0.116, r = front ? 0.196 : 0.202, group = front ? side : 0;
		function ring(profile: number[][], kind: number) {
			const rows: Section[] = profile.map(([d, radius]) => [d!, 0, 0, radius!, radius!]);
			parts.add(loft(rows, 1, 28).rotateZ(Math.PI / 2).translate(x, y, r + 0.003), kind, group);
		}
		ring([[-w, r - 0.042], [-w + 0.003, r - 0.022], [-w + 0.013, r - 0.006],
			[-w + 0.024, r - 0.001], [0, r], [w - 0.024, r - 0.001], [w - 0.013, r - 0.006],
			[w - 0.003, r - 0.022], [w, r - 0.042]], RUBBER);
		for (const face of [-1, 1]) {
			const lip = w * face;
			ring([[lip - 0.007, 0.122], [lip, 0.134], [lip + 0.007, 0.122]], ALLOY);
			ring([[lip - 0.009, 0.105], [lip + 0.009, 0.105]], CARBON);
		}
	}

	// Diffuser, floor and tub.
	parts.add(loft([[-0.39, 0, 0.085, 0.26, 0.026], [-0.34, 0, 0.081, 0.318, 0.04],
		[0.19, 0, 0.047, 0.315, 0.027], [0.29, 0, 0.045, 0.45, 0.025],
		[1.23, 0, 0.045, 0.45, 0.025], [1.39, 0, 0.052, 0.395, 0.028],
		[1.6, 0, 0.065, 0.13, 0.02]], 0.28), CARBON);
	parts.add(loft([[-0.23, 0, 0.16, 0.07, 0.06], [0.16, 0, 0.18, 0.116, 0.106],
		[0.55, 0, 0.197, 0.155, 0.153], [0.91, 0, 0.2, 0.208, 0.17],
		[1.18, 0, 0.195, 0.211, 0.158], [1.41, 0, 0.19, 0.164, 0.134],
		[1.66, 0, 0.208, 0.117, 0.098], [1.96, 0, 0.193, 0.083, 0.071],
		[2.23, 0, 0.152, 0.069, 0.06], [2.42, 0, 0.108, 0.053, 0.046],
		[2.47, 0, 0.098, 0.036, 0.032], [2.49, 0, 0.096, 0.014, 0.016]]), BODY);

	// Dorsal fin and roll hoop intake.
	parts.add(loft([[-0.1, 0, 0.27, 0.018, 0.08], [0.18, 0, 0.296, 0.027, 0.108],
		[0.58, 0, 0.35, 0.069, 0.127], [0.8, 0, 0.38, 0.103, 0.147],
		[0.88, 0, 0.421, 0.094, 0.111], [0.91, 0, 0.445, 0.077, 0.077]]), BODY);
	ball(0.906, 0, 0.469, 0.026, 0.064, 0.048, CARBON);
	ball(1.116, 0, 0.336, 0.235, 0.144, 0.053, CARBON);
	ball(1.07, 0, 0.389, 0.104, 0.094, 0.1, WHITE);
	ball(1.127, 0, 0.413, 0.062, 0.092, 0.051, VISOR);
	pipe([[0.91, -0.14, 0.383], [1.13, -0.147, 0.473], [1.285, -0.089, 0.479],
		[1.322, 0, 0.473], [1.285, 0.089, 0.479], [1.13, 0.147, 0.473], [0.91, 0.14, 0.383]], 0.019, CARBON);
	strut([1.322, 0, 0.473], [1.372, 0, 0.312], 0.017);

	wing(2.446, 0.058, 0.564, 0.087, 0.089, CARBON);
	wing(2.318, 0.091, 0.56, 0.052, 0.065, CARBON);
	wing(2.222, 0.127, 0.556, 0.045, 0.049, BODY);
	wing(2.159, 0.157, 0.55, 0.024, 0.042, CARBON);
	wing(-0.327, 0.438, 0.405, 0.11, 0.009, CARBON);
	wing(-0.488, 0.499, 0.405, 0.057, 0.003, CARBON);
	wing(-0.534, 0.518, 0.4, 0.011, 0, BODY);
	wing(-0.3, 0.204, 0.318, 0.063, 0, CARBON);
	ball(-0.548, 0, 0.146, 0.055, 0.046, 0.036, LIGHT);

	for (const s of [-1, 1]) {
		wheel(true, s);
		wheel(false, s);
		// Undercut the inlet, then pinch the flank back against the gearbox.
		parts.add(loft([[0.09, s * 0.106, 0.145, 0.041, 0.059],
			[0.29, s * 0.126, 0.15, 0.073, 0.082], [0.49, s * 0.175, 0.157, 0.094, 0.094],
			[0.74, s * 0.231, 0.185, 0.121, 0.108], [0.99, s * 0.266, 0.224, 0.146, 0.111],
			[1.16, s * 0.268, 0.24, 0.149, 0.096], [1.244, s * 0.264, 0.25, 0.134, 0.078],
			[1.265, s * 0.26, 0.256, 0.112, 0.056]], 0.78), BODY);
		ball(1.26, s * 0.283, 0.242, 0.038, 0.114, 0.055, CARBON);
		pipe([[0.34, s * 0.197, 0.172], [0.69, s * 0.336, 0.21],
			[1.03, s * 0.407, 0.265], [1.2, s * 0.39, 0.292]], 0.009, WHITE);
		strut([0.31, s * 0.443, 0.072], [1.25, s * 0.443, 0.072], 0.012, ALLOY);
		strut([1.297, s * 0.137, 0.311], [1.361, s * 0.339, 0.343], 0.012);
		ball(1.36, s * 0.339, 0.343, 0.034, 0.075, 0.028, BODY);
		for (const z of [0.112, 0.254]) {
			strut([1.52, s * 0.096, z], [WHEELBASE, s * 0.412, z * 0.8 + 0.043], 0.014);
			strut([2.04, s * 0.048, z], [WHEELBASE, s * 0.412, z * 0.8 + 0.043], 0.013);
			strut([0.325, s * 0.081, z], [0, s * 0.375, z * 0.77 + 0.04], 0.015);
			strut([-0.162, s * 0.05, z], [0, s * 0.375, z * 0.77 + 0.04], 0.015);
		}
		strut([1.68, s * 0.094, 0.288], [WHEELBASE, s * 0.4, 0.109], 0.011, ALLOY);
		strut([0.24, s * 0.112, 0.31], [0, s * 0.36, 0.112], 0.013, ALLOY);
		strut([-0.175, s * 0.072, 0.104], [-0.334, s * 0.072, 0.444], 0.024);
		parts.add(loft([[2.087, s * 0.558, 0.127, 0.01, 0.062], [2.121, s * 0.561, 0.118, 0.015, 0.086],
			[2.375, s * 0.567, 0.089, 0.012, 0.061], [2.45, s * 0.567, 0.074, 0.009, 0.036]], 0.47, 12), BODY);
		parts.add(loft([[-0.553, s * 0.404, 0.454, 0.01, 0.076], [-0.51, s * 0.404, 0.419, 0.016, 0.121],
			[-0.31, s * 0.401, 0.351, 0.015, 0.166], [-0.222, s * 0.391, 0.351, 0.009, 0.122]], 0.51, 12), BODY);
	}
	return parts.build();
}

const vertex = /* glsl */`
	attribute vec2 part;
	uniform vec4 axle;
	varying vec3 local, n, eye;
	varying float kind;
	mat2 turn(float a) {
		return mat2(cos(a), sin(a), -sin(a), cos(a));
	}
	void main() {
		local = position;
		n = normal;
		kind = part.x;
		if (part.y != 0.0) {
			vec2 hub = vec2(${WHEELBASE}, part.y * ${FRONT_OFFSET});
			mat2 steer = turn(-${STEER} * axle.w);
			local.xy = hub + steer * (local.xy - hub);
			n.xy = steer * n.xy;
		}
		mat2 yaw = turn(axle.z);
		vec3 p = vec3(yaw * local.xy + axle.xy, local.z);
		eye = cameraPosition - p;
		eye.xy = transpose(yaw) * eye.xy;
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;

const fragment = /* glsl */`
	${studio}
	varying vec3 local, n, eye;
	varying float kind;
	void main() {
		vec3 N = normalize(n), V = normalize(eye), R = reflect(-V, N);
		vec3 coat = studio(local, R);
		float f = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
		float diffuse = max(0.0, dot(N, normalize(vec3(0.33, 0.57, 0.81))));
		vec3 c;
		if (kind < 0.5) {
			c = red * ${PAINT} * (0.19 + 0.87 * diffuse) + coat * (0.21 + 0.72 * f);
		} else if (kind < 1.5) {
			c = carbon(local.xy * 5.0, N, V, coat);
		} else if (kind < 2.5) {
			float satin = pow(max(0.0, dot(R, normalize(vec3(-0.54, 0.21, 0.81)))), 7.0);
			c = ice * (0.009 + 0.019 * diffuse + 0.066 * satin) + coat * (0.036 + 0.17 * f);
		} else if (kind < 3.5) c = ice * 0.127 + 0.83 * coat;
		else if (kind < 4.5) c = ice * (0.49 + 0.86 * diffuse) + coat;
		else if (kind < 5.5) c = vec3(0.008, 0.018, 0.025) + 0.55 * coat;
		else c = 5.0 * red;
		c += ${RIM_GAIN} * f * mix(red, ice, smoothstep(-0.87, 0.45, N.y)) * (0.26 + 0.74 * abs(N.y));
		gl_FragColor = vec4(c, 1.0);
	}
`;

export function addCar(scene: Scene, u: Uniforms): void {
	mesh(scene, carGeometry(), u, vertex, fragment);
}
