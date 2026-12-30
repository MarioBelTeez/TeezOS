import {
	AdditiveBlending, BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Scene,
} from "three";
import type { QualityTier } from "../../quality.ts";
import { seededRandom, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { fieldGLSL } from "./field.ts";
import { windTime } from "./motion.ts";
import { mesh, type Uniforms } from "./studio.ts";

const COUNT = { high: 5000, medium: 2500, low: 1000 };
const SEGMENTS = { high: 48, medium: 36, low: 28 };
const LUMINANCE = 0.5;
const WAKE = 0.2;
const COMPRESSION = 0.46;
const MIN_HALF_WIDTH = 1.12;

function ribbons(tier: QualityTier): InstancedBufferGeometry {
	const g = new InstancedBufferGeometry(), steps = SEGMENTS[tier];
	const p: number[] = [], index: number[] = [];
	for (let i = 0; i <= steps; i++) {
		p.push(i / steps, -1, 0, i / steps, 1, 0);
		const j = i * 2;
		if (i) index.push(j - 2, j, j + 1, j - 2, j + 1, j - 1);
	}
	const random = seededRandom(0x88e1);
	const seeds = new Float32Array(COUNT[tier] * 4);
	for (let i = 0; i < seeds.length; i++) seeds[i] = random();
	g.setAttribute("position", new BufferAttribute(new Float32Array(p), 3));
	g.setAttribute("seed", new InstancedBufferAttribute(seeds, 4));
	g.setIndex(index);
	g.instanceCount = COUNT[tier];
	return g;
}

const vertex = /* glsl */`
	${fieldGLSL}
	attribute vec4 seed;
	uniform vec4 air;
	uniform vec2 viewSize, resolution;
	varying vec2 uvLine;
	varying vec3 light;
	void main() {
		float clock = air.x, shape = air.y, rev = air.z;
		float layer = 2.0 * seed.z - 1.0;
		float travel = (32.0 * clock + 42.0 * clock * clock) * (0.83 + 0.46 * seed.w);
		float run = max(66.0, viewSize.x * 1.37 + 26.0);
		float len = (7.0 + 15.0 * seed.z) * (0.78 + 0.4 * rev);
		float x = mod(seed.x * run + travel, run) - run * 0.5 + (position.x - 0.5) * len;
		float y = (seed.y - 0.5) * 25.0;
		float depth = layer * 4.7 + x * 0.085;
		float wave = sin(0.6 * x + 0.77 * y - 5.0 * clock + layer);
		y += 0.10 * wave + 0.012 * sin(1.86 * x - 9.0 * clock + seed.w * 19.0);
		float downstream = smoothstep(3.0, 8.0, x) * exp(-max(0.0, x - 8.0) * 0.13);
		float wake = downstream * (1.0 - smoothstep(2.4, 5.8, abs(y)));
		float curl = 1.9 * x + 0.65 * y - 14.0 * clock;
		y += ${WAKE} * wake * (sin(curl) + 0.37 * sin(2.3 * curl + layer));
		x += wake * 0.21 * cos(curl);
		// A broad bow wave diverts the outer sheets. The inner ones thread
		// the gaps, following the nearest surface normal in the field.
		y += shape * exp(-0.036 * x * x) * 1.63 * y / (1.0 + 0.32 * y * y);
		vec2 p = vec2(x, y);
		vec3 f = sampleField(p);
		float proximity = 1.0 - smoothstep(-0.12, 1.17, f.x);
		float gap = 0.025 + ${COMPRESSION} * max(f.x, 0.0);
		p += shape * f.yz * proximity * (gap - f.x);
		vec3 checkField = sampleField(p);
		p += shape * checkField.yz * max(0.0, 0.042 - checkField.x);
		depth *= 1.0 - shape * (1.0 - smoothstep(0.8, 3.8, f.x));
		float pixel = viewSize.y / resolution.y;
		// Most of the air is barely there; a few streams carry the light, some as wide, soft vapour.
		float star = fract(seed.x * 91.7 + seed.y * 13.1);
		float vapour = step(0.94, star);
		float bright = 0.07 + 5.2 * pow(star, 14.0) * (1.0 - vapour);
		float width = mix(0.010 + 0.03 * pow(star, 6.0), 0.20 + 0.25 * seed.w, vapour);
		float halfWidth = max(width, pixel * ${MIN_HALF_WIDTH});
		float energy = min(1.0, 0.022 / halfWidth) * (0.48 + 0.52 * seed.z) * mix(bright, 0.55, vapour) * (0.10 + 0.90 * exp(-0.032 * y * y));
		vec2 tangent = vec2(-checkField.z, checkField.y);
		vec2 side = mix(vec2(0.0, 1.0), checkField.yz * sign(checkField.z + 0.0001),
			shape * proximity * 0.83 * abs(tangent.x));
		p += side * position.y * halfWidth;
		uvLine = position.xy;
		vec3 tint = seed.w < 0.2 ? vec3(1.9, 0.015, 0.025) : vec3(0.69, 0.83, 1.0);
		float density = smoothstep(seed.w * 0.46, seed.w * 0.46 + 0.4, 0.39 + rev);
		light = tint * energy * density * air.w * (1.0 - 0.76 * wake) * (1.0 + 16.0 * proximity * proximity * shape * (1.0 - 0.9 * vapour) * (1.0 - 0.75 * smoothstep(0.75, 1.0, star)));
		gl_Position = projectionMatrix * viewMatrix * vec4(p, depth, 1.0);
	}
`;

const fragment = /* glsl */`
	varying vec2 uvLine;
	varying vec3 light;
	void main() {
		float a = max(0.0, 1.0 - uvLine.y * uvLine.y);
		float b = smoothstep(0.0, 0.58, uvLine.x) * (1.0 - smoothstep(0.79, 1.0, uvLine.x));
		gl_FragColor = vec4(light * a * a * b, 1.0);
	}
`;

export function buildWind(u: Uniforms, tier: QualityTier): Scene {
	const scene = new Scene();
	mesh(scene, ribbons(tier), u, vertex, fragment, {
		side: DoubleSide, forceSinglePass: true, blending: AdditiveBlending, transparent: true, depthWrite: false, depthTest: false,
	});
	return scene;
}

export function windAt(u: Uniforms, t: number, tier: QualityTier): void {
	const rev = span(t, C.wind, C.silence);
	const hold = smooth(t, C.silence, C.silence + 0.034);
	u.air.value.set(windTime(t), smooth(t, C.wind, C.shape), rev,
		LUMINANCE * Math.sqrt(COUNT.high / COUNT[tier]) * (0.45 + 0.85 * rev) * (1 - 0.999 * hold));
	u.edge.value = hold;
}
