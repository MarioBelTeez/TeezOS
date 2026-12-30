import {
	BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, ExtrudeGeometry, Path, PlaneGeometry, Scene,
	Shape, TubeGeometry, Vector3,
} from "three";
import { smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { Parts } from "./parts.ts";
import { mesh, studio, type Uniforms } from "./studio.ts";

const BLADES = 11;
const MODULE = 0.18;
const TEETH = [24, 18] as const;
const SIZES = TEETH.map((n) => n * MODULE / 2);
const STRIP = 0.025;
const HEAT = 1.65;
/** The light in the opening: low sun and glowing metal. Nothing in it is grey or blue. */
const LAMP = "vec3(1.0, 0.80, 0.56)";
const warmStudio = studio
	.replace("const vec3 ice = vec3(0.77, 0.87, 1.0)", `const vec3 ice = ${LAMP}`)
	.replace("vec3(1.0, 0.07, 0.03) * c * 1.1", "vec3(1.0, 0.10, 0.012) * c * 1.5");
const TAU = Math.PI * 2;

function carbonPanel(): BufferGeometry {
	const g = new PlaneGeometry(24, 19, 18, 96);
	const p = g.getAttribute("position");
	for (let i = 0; i < p.count; i++) {
		const x = p.getX(i), y = p.getY(i);
		p.setZ(i, -0.24 * y * y - 0.014 * x * x + 0.032 * x * y);
	}
	g.computeVertexNormals();
	g.rotateZ(-0.24).rotateX(-0.18);
	const parts = new Parts();
	parts.add(g, 0);
	return parts.build();
}

// Each radial station carries a rolled leading edge, two skins and a root.
function blade(split: boolean, angle: number): BufferGeometry {
	const p: number[] = [], idx: number[] = [];
	const profile = [[0, -1], [0.45, -1], [0.91, -1], [0.988, -0.74], [1, 0], [0.988, 0.74], [0.91, 1], [0.45, 1], [0, 1]];
	const rows = 22, stride = profile.length;
	for (let i = 0; i <= rows; i++) {
		const u = (split ? 0.31 : 0) + (split ? 0.69 : 1) * i / rows;
		const r = 0.32 + u * 1.73;
		for (let j = 0; j < stride; j++) {
			const [h, side] = profile[j]!;
			const a = angle + 0.95 * u * u + h! * (0.52 - 0.84 * u) + side! * 0.026 / r;
			p.push(r * Math.cos(a), r * Math.sin(a), -0.38 + h! * (0.36 + 1.12 * (1 - u) ** 2));
			if (i === 0) continue;
			const b = i * stride + j, c = i * stride + (j + 1) % stride;
			idx.push(b - stride, b, c, b - stride, c, c - stride);
			if (i === rows && j > 0 && j < stride - 1) idx.push(i * stride, b, c, 0, j + 1, j);
		}
	}
	const g = new BufferGeometry();
	g.setAttribute("position", new BufferAttribute(new Float32Array(p), 3));
	g.setIndex(idx);
	g.computeVertexNormals();
	return g;
}

function turbine(): BufferGeometry {
	const parts = new Parts();
	for (let i = 0; i < BLADES * 2; i++) parts.add(blade(i % 2 === 1, Math.PI * i / BLADES), 1, 1);
	parts.lathe([[0, -0.41], [1.92, -0.41], [2.07, -0.35], [2.1, 0.02], [2.14, 0.1], [2.24, 0.16],
		[2.34, 0.16], [2.42, 0.1], [2.55, -0.04], [2.59, -0.05], [2.62, 0.03], [2.72, 0.03], [2.8, -0.08], [4, -0.3]], 2);
	parts.lathe([[0.48, -0.41], [0.46, 0.53], [0.37, 1.02], [0.33, 1.06], [0, 1.06]], 3, 1);
	parts.lathe([[0.30, 1.04], [0.30, 1.24], [0.25, 1.29], [0.10, 1.29], [0.08, 1.23], [0, 1.23]], 3, 1, 0, 0, 0, 6);
	return parts.build().rotateY(-0.51).rotateX(0.26).translate(-0.19, 0.06, 0);
}

function gears(): BufferGeometry {
	const parts = new Parts();
	TEETH.forEach((teeth, i) => {
		const pitch = SIZES[i]!, x = i ? pitch : -pitch;
		const base = pitch * Math.cos(Math.PI / 9), root = pitch - 1.25 * MODULE;
		const shape = new Shape();
		const half = Math.PI / (2 * teeth) + Math.tan(Math.PI / 9) - Math.PI / 9 - 0.006 / pitch;
		const point = (r: number, a: number, start = false) => {
			if (start) shape.moveTo(r * Math.cos(a), r * Math.sin(a));
			else shape.lineTo(r * Math.cos(a), r * Math.sin(a));
		};
		for (let j = 0; j < teeth; j++) {
			const angle = TAU * (j + i * 0.5) / teeth;
			for (const sign of [-1, 1]) {
				if (sign < 0) point(root, angle - half - 0.018, j === 0);
				for (let k = 0; k <= 4; k++) {
					const r = base + (pitch + MODULE - base) * (sign < 0 ? k : 4 - k) / 4;
					const a = Math.acos(base / r);
					point(r, angle + sign * (half - Math.tan(a) + a));
				}
				if (sign > 0) point(root, angle + half + 0.018);
			}
		}
		for (let j = 0; j < 6; j++) {
			const a = j * TAU / 6;
			const hole = new Path();
			hole.absarc(pitch * 0.56 * Math.cos(a), pitch * 0.56 * Math.sin(a), pitch * 0.158, 0, TAU, true);
			shape.holes.push(hole);
		}
		const bore = new Path();
		bore.absarc(0, 0, 0.39, 0, TAU, true);
		shape.holes.push(bore);
		// Keep the maximum bevel extent on the involute, leaving backlash.
		const gear = new ExtrudeGeometry(shape, {
			depth: 0.38, bevelThickness: 0.038, bevelSize: 0.021, bevelOffset: -0.021, bevelSegments: 2, curveSegments: 12,
		});
		parts.add(gear.translate(x, 0, -0.18), 4, i + 2);
		parts.lathe([[0.37, -1.7], [0.37, 0.26], [0.54, 0.27], [0.56, 0.32], [0.54, 0.39], [0.36, 0.39],
			[0.33, 0.44], [0.33, 0.85], [0.29, 0.89], [0.12, 0.89], [0.09, 0.82], [0, 0.82]], 3, i + 2, x);
	});
	return parts.build().rotateX(0.48).rotateZ(0.24);
}

function exhaust(): BufferGeometry {
	const parts = new Parts();
	for (let i = 0; i < 4; i++) {
		const x = (i - 1.5) * 1.14;
		const path = new CatmullRomCurve3([
			new Vector3(x - 1.2, 3.8, -2.7), new Vector3(x - 0.92, 1.63, -1.38),
			new Vector3(x - 0.65, 0.82, 0.28), new Vector3(x - 0.14, 0.05, 0.68 - 0.09 * x * x),
			new Vector3(1.25 + 0.34 * x, -1.16, 0.24 + (i % 2) * 0.42), new Vector3(2.35, -2.1, 0.09),
		]);
		parts.add(new TubeGeometry(path, 48, 0.46, 32, false), 5, i);
	}
	const collector = new CatmullRomCurve3([new Vector3(1.42, -1.34, 0.43), new Vector3(2.53, -2.18, 0.06), new Vector3(5, -3.1, -0.62)]);
	parts.add(new TubeGeometry(collector, 24, 0.86, 48, false), 5, 4);
	return parts.build().translate(-0.12, 0.21, 0);
}

const vertex = /* glsl */`
	attribute vec2 part;
	uniform float phase;
	varying vec3 p, n, local;
	varying vec2 id;
	mat2 turn(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
	void main() {
		p = position;
		n = normal;
		id = part;
		local = p;
		if (part.x > 0.5 && part.x < 4.5) {
			if (part.y < 1.5) {
				p.xy -= vec2(-0.19, 0.06);
				p.yz = turn(-0.26) * p.yz;
				p.xz = turn(-0.51) * p.xz;
				n.yz = turn(-0.26) * n.yz;
				n.xz = turn(-0.51) * n.xz;
				local = p;
				mat2 spin = turn(part.y * (0.14 * phase + 2.36 * phase * phase));
				p.xy = spin * p.xy;
				n.xy = spin * n.xy;
				p.xz = turn(0.51) * p.xz;
				n.xz = turn(0.51) * n.xz;
				p.yz = turn(0.26) * p.yz;
				n.yz = turn(0.26) * n.yz;
				p.xy += vec2(-0.19, 0.06);
			} else {
				float x = part.y < 2.5 ? -${SIZES[0]} : ${SIZES[1]};
				p.xy = turn(-0.24) * p.xy;
				n.xy = turn(-0.24) * n.xy;
				p.yz = turn(-0.48) * p.yz;
				n.yz = turn(-0.48) * n.yz;
				p.x -= x;
				local = p;
				mat2 spin = turn(phase * 1.24 / x);
				p.xy = spin * p.xy;
				n.xy = spin * n.xy;
				p.x += x;
				p.yz = turn(0.48) * p.yz;
				n.yz = turn(0.48) * n.yz;
				p.xy = turn(0.24) * p.xy;
				n.xy = turn(0.24) * n.xy;
			}
		}
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;

const fragment = /* glsl */`
	${warmStudio}
	const vec3 ember = vec3(1.0, 0.105, 0.008);
	uniform float phase, macro;
	varying vec3 p, n, local;
	varying vec2 id;
	void main() {
		vec3 v = normalize(cameraPosition - p);
		vec3 N = normalize(n) * (gl_FrontFacing ? 1.0 : -1.0);
		vec3 ray = reflect(-v, N);
		vec3 light = studio(p, ray);
		float rimLight = pow(1.0 - abs(dot(N, v)), 3.0);
		float radius = length(local.xy);
		float grain = filteredWave(radius * 310.0) + 0.52 * filteredWave(radius * 153.0);
		vec3 c;
		if (id.x < 0.5) {
			float y = dot(p.xy, vec2(0.238, 0.971)) + 0.034 * p.x;
			float line = y + (macro < 0.0 ? 0.05 : 0.89);
			float power = macro < 0.0 ? smoothstep(0.0, 0.26, phase) : 1.0;
			float reflection = panel(p, ray, vec3(0.0, -1.95, 1.6), vec3(8.0, -1.95, 0.0), vec3(0.024, 0.1, 0.0));
			c = carbon(p.xy, N, v, 2.4 * light) * (macro < 0.0 ? 0.07 * power : 1.0);
			c += ember * power * (3.2 * stripe(line, ${STRIP}, 0.009) + 0.34 * exp(-6.0 * abs(line)) + 0.82 * reflection);
		} else if (id.x < 4.5) {
			float occlusion = smoothstep(-0.48, 0.19, local.z);
			float polish = id.x < 1.5 ? 0.85 : id.x < 2.5 ? 0.27 : 0.57;
			c = (0.018 + 0.055 * max(N.y, 0.0) + 0.16 * rimLight) * ice + polish * light * (1.0 + 0.13 * grain);
			c *= 0.18 + 0.82 * occlusion;
			if (abs(id.x - 2.0) < 0.1) c += ice * (0.92 * stripe(radius - 2.19, 0.019, 0.012) + 0.12 * exp(-8.0 * abs(radius - 2.19)));
			if (id.x > 3.5) c *= 0.68 + 0.32 * smoothstep(0.56, 0.69, radius);
		} else {
			float hot = phase * 0.76 + 0.23 - p.y * 0.21 + 0.08 * sin(3.2 * p.x + id.y);
			vec3 oxide = mix(vec3(0.10, 0.075, 0.055), vec3(0.50, 0.25, 0.07), smoothstep(0.04, 0.36, hot));
			oxide = mix(oxide, vec3(0.30, 0.045, 0.012), smoothstep(0.32, 0.59, hot));
			float heat = smoothstep(0.53, 1.32, hot);
			float lit = 0.5 + 0.5 * dot(N, normalize(vec3(-0.5, 0.75, 0.45)));
			float turned = filteredWave(local.x * 26.0 + local.y * 19.0);
			c = oxide * (0.04 + 0.34 * lit * lit + 0.02 * turned) + light * mix(vec3(0.62), oxide, 0.45) * 0.8 + ice * rimLight * 0.05;
			c += vec3(1.0, 0.035 + 0.16 * heat, 0.004) * heat * ${HEAT} * (0.30 + 0.75 * lit);
		}
		// Copper in the shadows, pale gold where the lamp hits, and black between.
		float level = max(c.r, max(c.g, c.b));
		c *= mix(vec3(0.62, 0.13, 0.035), vec3(1.22, 1.10, 0.92), smoothstep(0.015, 0.42, level));
		gl_FragColor = vec4(c, clamp(0.5 + 0.23 * p.z, 0.0, 1.0));
	}
`;

export function buildMacros(u: Uniforms): Scene[] {
	return [carbonPanel(), turbine(), gears(), exhaust()].map((geometry) => {
		const scene = new Scene();
		mesh(scene, geometry, u, vertex, fragment, { side: DoubleSide });
		return scene;
	});
}

export function macroAt(u: Uniforms, t: number): number {
	const m = C.macros;
	const i = t < m[0] ? -1 : t < m[1] ? 0 : t < m[2] ? 1 : t < m[3] ? 2 : 3;
	const k = span(t, i === -1 ? C.ignition : m[i], m[i + 1] ?? C.grid);
	u.macro.value = i;
	u.phase.value = k;
	u.key.value.set(-3.4 + 6.5 * k, 0, 3.6);
	u.fill.value.set(0, 3.3, 1.8 - 2.3 * k);
	u.rim.value.set(4.5, -1.5, 2.6 - 3.8 * k);
	u.focus.value.set(i === 1 ? 0.58 : i === 3 ? 0.63 : 0.51, i === 1 ? 0.034 + 0.34 * smooth(k, 0, 1) : 0, i === 3 ? k : 0);
	return Math.max(i, 0);
}
