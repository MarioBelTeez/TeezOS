import {
	AdditiveBlending, BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry,
	PlaneGeometry, Scene, ShapeUtils, Vector2,
} from "three";
import { LOGO_OUTLINE, LOGO_SILHOUETTES } from "../../logo-data.ts";
import { logoFaces, LOGO_DEPTH, outlineOf } from "../../logo.ts";
import { seededRandom, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { fieldGLSL } from "./field.ts";
import { mesh, studio, type Uniforms } from "./studio.ts";

const BEVEL = 0.084, FRONT = -0.01, BACK = -LOGO_DEPTH;
const FLOOR = -5.24;
const SPARKS = 58;
const EDGE_GAIN = 2.1;
const RING_SPEED = 29;
const SOFTBOX_TRAVEL = 13.8;
const DARK = 0.004025;
/** The T lands with the heat of the tyres still in it; this is how fast it cools. */
const COOLING = 5.5;

export function titaniumGeometry(): BufferGeometry {
	const p: number[] = [], n: number[] = [], cut: number[] = [], paint: number[] = [], piece: number[] = [];
	const faces = logoFaces(), a = faces.attributes;
	for (let i = 0; i < a.position!.count; i++) {
		p.push(a.position!.getX(i), a.position!.getY(i), a.position!.getZ(i));
		n.push(a.normal!.getX(i), a.normal!.getY(i), a.normal!.getZ(i));
		paint.push(a.color!.getX(i), a.color!.getY(i), a.color!.getZ(i));
		piece.push(a.piece!.getX(i));
		cut.push(0, 0, 0, 0);
	}
	faces.dispose();

	LOGO_SILHOUETTES.forEach(({ points }, id) => {
		const outer = outlineOf(points, LOGO_OUTLINE.width);
		const inner = outlineOf(points, LOGO_OUTLINE.width - BEVEL * 100);
		function vertex(i: number, z: number, nx: number, ny: number, nz: number, inset: boolean, dz: number, kind: number) {
			const v = outer[i]!, w = inner[i]!;
			p.push(v.x, v.y, z);
			n.push(nx, ny, nz);
			paint.push(DARK, DARK, DARK);
			piece.push(id);
			cut.push(inset ? w.x - v.x : 0, inset ? w.y - v.y : 0, dz, kind);
		}
		const forward = [0, 1, 2, 2, 1, 3], reverse = [0, 2, 1, 2, 3, 1];
		const side = new Vector2();
		outer.forEach((v, i) => {
			const j = (i + 1) % outer.length, w = outer[j]!;
			side.set(w.y - v.y, v.x - w.x).normalize();
			// CCW contour: tangent crossed with +Z points out of the body.
			for (const k of forward) vertex(k % 2 ? j : i, k < 2 ? BACK : FRONT, side.x, side.y, 0,
				false, k < 2 ? BEVEL : -BEVEL, 1);
			for (const sign of [1, -1]) {
				for (const k of sign === 1 ? forward : reverse) {
					vertex(k % 2 ? j : i, sign === 1 ? FRONT : BACK, side.x, side.y, sign * (k < 2 ? 0.19 : 3.9),
						k >= 2, k < 2 ? -sign * BEVEL : 0, 2);
				}
			}
		});
		for (const triangle of ShapeUtils.triangulateShape(outer, [])) {
			for (const i of triangle) vertex(i, FRONT, 0, 0, 1, true, 0, 3);
			for (const i of triangle.reverse()) vertex(i, BACK, 0, 0, -1, true, 0, 3);
		}
	});
	const g = new BufferGeometry();
	for (const [key, data, size] of [
		["position", p, 3], ["normal", n, 3], ["cut", cut, 4], ["color", paint, 3], ["piece", piece, 1],
	] as const) g.setAttribute(key, new BufferAttribute(new Float32Array(data), size));
	return g;
}

const bodyVertex = /* glsl */`
	attribute vec4 cut;
	attribute float piece;
	uniform float finish;
	varying vec3 p, n, paint;
	varying vec2 id;
	void main() {
		p = position + cut.xyz * finish;
		n = normal;
		id = vec2(piece, cut.w);
		paint = color;
		gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
	}
`;

const bodyFragment = /* glsl */`
	${studio}
	uniform float finish, sweep, edge, fade, phase;
	varying vec3 p, n, paint;
	varying vec2 id;
	void main() {
		if (finish == 0.0) {
			gl_FragColor = vec4(paint, 1.0);
			return;
		}
		vec3 N = normalize(n), v = normalize(cameraPosition - p);
		float grain = filteredWave(139.0 * p.y + sin(4.0 * p.x)) * 0.54
			+ filteredWave(251.0 * p.y + 0.7 * sin(2.1 * p.x)) * 0.23 + 0.23 * filteredWave(76.0 * p.y);
		vec3 r = reflect(-v, normalize(N + vec3(0.0, 0.043 * grain, 0.0)));
		vec3 env = studio(p, r);
		float fresnel = pow(1.0 - clamp(dot(N, v), 0.0, 1.0), 3.0);
		float keyLight = max(0.0, dot(N, normalize(vec3(-3.0, 6.0, 4.0) - p)));
		float lower = smoothstep(0.08, 0.61, -N.y);
		float rimLight = ${EDGE_GAIN} * edge * lower;
		vec3 c;
		if (id.y < 0.5) {
			float brush = 0.92 + 0.14 * grain;
			float diffuse = 0.067 + 0.21 * keyLight;
			if (id.x < 1.5) {
				// Polished metal is mostly what stands around it: a bright ceiling, a dark horizon, a floor with some light.
				float up = r.y + 0.55 * N.y + 0.25 * N.x;
				float room = 0.10 + 0.62 * smoothstep(-0.05, 0.75, up) + 0.20 * smoothstep(-0.1, -0.7, up) + 0.05 * p.y;
				c = vec3(0.86, 0.91, 0.98) * (diffuse * 0.6 + room * 0.62 + 0.95 * env) * brush;
			} else if (id.x < 2.5) {
				vec3 candy = vec3(0.75294, 0.00182, 0.00651);
				c = candy * (0.24 + 0.51 * keyLight + 0.62 * env) + env * (0.075 + fresnel * 0.36);
				float streak = 0.72 + 0.28 * filteredWave(p.y > 0.48 ? 23.0 * p.y : 23.0 * p.x);
				c += vec3(1.5, 0.21, 0.02) * streak * exp(-${COOLING} * phase);
			} else {
				c = red * (0.12 + 0.28 * keyLight + 0.64 * env) * brush + 0.038 * env;
			}
			c += ice * fresnel * 0.23;
		} else if (id.y < 1.5) {
			c = carbon(vec2(p.x + p.y, p.z), N, v, env);
		} else if (id.y < 2.5) {
			c = (0.09 + 0.34 * max(0.0, N.y) + 0.24 * fresnel) * ice + env * 1.5 + red * rimLight;
		} else {
			c = ice * 0.016 + env * 0.16;
		}
		// A second trailing edge anneals the surface back to the exact paint.
		float local = smoothstep(p.x - 2.6, p.x + 2.6, sweep);
		float coat = finish * (1.0 - fade * local);
		gl_FragColor = vec4(mix(paint, c, coat), 1.0);
	}
`;

const floorVertex = /* glsl */`
	varying vec3 p;
	void main() {
		p = position;
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;

const floorFragment = /* glsl */`
	${studio}
	${fieldGLSL}
	uniform vec3 backdrop;
	uniform float phase, finish, edge;
	varying vec3 p;
	void main() {
		vec3 v = normalize(cameraPosition - p);
		vec3 ray = reflect(-v, vec3(0.0, 1.0, 0.0));
		vec2 mirror = p.xy - ray.xy * p.z / ray.z;
		float rough = filteredWave(31.0 * p.z + 7.0 * p.x) * 0.055 + filteredWave(43.0 * p.x) * 0.026;
		float d = sampleField(mirror + vec2(rough, rough * 1.8)).x;
		float r = length(p.xz);
		float fog = exp(-0.135 * r);
		vec3 c = fog * 0.010 * ice;
		c += fog * edge * red * (0.18 * exp(-abs(d) * 5.0) + 0.084 * exp(-0.49 * r));
		c += fog * ice * 0.066 * (1.0 - smoothstep(-0.14, 0.13, d));
		float radius = 1.1 + ${RING_SPEED.toFixed(1)} * phase / (1.0 + phase);
		float ripple = sin(3.0 * p.x + 1.53 * p.z) * sin(2.8 * p.z - 13.0 * phase);
		float mist = sin(4.4 * p.x - 2.9 * p.z + ripple) * sin(1.6 * p.z + 7.0 * phase);
		float billow = sin(5.0 * atan(p.z, p.x) + 3.0 * phase) + 0.6 * sin(9.0 * atan(p.z, p.x) - 5.0 * phase);
		float shell = (r - radius + 0.16 * billow) / (0.7 + 3.0 * phase);
		shell *= shell > 0.0 ? 1.7 : 0.6;
		float vapour = exp(-shell * shell) * (0.62 + 0.07 * mist + 0.05 * ripple + 0.12 * billow) * (1.0 - smoothstep(0.04, 0.56, phase));
		c += mix(ice, red, 0.32 * fog) * 0.36 * vapour;
		gl_FragColor = vec4(backdrop + finish * c, 1.0);
	}
`;

function sparks(): InstancedBufferGeometry {
	const g = new InstancedBufferGeometry(), random = seededRandom(0xc01d);
	g.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	const seeds = new Float32Array(4 * SPARKS);
	for (let i = 0; i < seeds.length; i++) seeds[i] = random();
	g.setAttribute("seed", new InstancedBufferAttribute(seeds, 4));
	g.instanceCount = SPARKS;
	return g;
}

const sparkVertex = /* glsl */`
	attribute vec4 seed;
	uniform float phase;
	uniform vec2 resolution, viewSize;
	varying vec2 uvSpark;
	varying float power;
	void main() {
		float x = seed.x * 2.0 - 1.0;
		vec3 p = vec3(x * (4.4 + phase * 7.0), -4.3 + 5.3 * seed.y - phase * (0.7 + 3.0 * seed.z) - 6.0 * phase * phase, 0.42 + seed.z);
		float size = max(0.018 + 0.024 * seed.w, 1.45 * viewSize.y / resolution.y);
		p.xy += position.xy * vec2(size, size * (1.4 + 3.0 * phase));
		power = (1.0 - smoothstep(0.01, 0.16 + 0.36 * seed.w, phase)) * smoothstep(-5.2, -4.6, p.y);
		uvSpark = position.xy;
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;

const sparkFragment = /* glsl */`
	varying vec2 uvSpark;
	varying float power;
	void main() {
		gl_FragColor = vec4(vec3(2.0, 0.34 * power, 0.02) * power * max(0.0, 1.0 - dot(uvSpark, uvSpark)), 1.0);
	}
`;

export function buildTitanium(u: Uniforms) {
	const scene = new Scene();
	mesh(scene, titaniumGeometry(), u, bodyVertex, bodyFragment, { vertexColors: true });
	const floor = mesh(scene, new PlaneGeometry(92, 65).rotateX(-Math.PI / 2).translate(0, FLOOR, 0), u, floorVertex, floorFragment);
	const dust = mesh(scene, sparks(), u, sparkVertex, sparkFragment, { transparent: true, blending: AdditiveBlending, depthWrite: false });
	return { scene, floor, dust };
}

export function titaniumAt(u: Uniforms, t: number): void {
	const age = t - C.impact;
	u.phase.value = age;
	u.key.value.set(SOFTBOX_TRAVEL * (span(t, C.sweepFrom, C.sweepTo) - 0.5), 0.24, 5.7);
	u.fill.value.set(0, 6.3, 2.6);
	u.rim.value.set(-5.6, 0, 1.2);
	u.edge.value = 0.74 + 0.82 * Math.exp(-age * 8) + 0.32 * smooth(t, C.click - 0.04, C.click);
	u.sweep.value = 15 * (span(t, C.click, C.clear) - 0.5);
	u.fade.value = smooth(t, C.click, C.click + 0.08);
}
