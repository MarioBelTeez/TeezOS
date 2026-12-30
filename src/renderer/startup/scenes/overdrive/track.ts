import {
	AdditiveBlending, BufferAttribute, InstancedBufferGeometry, PlaneGeometry, Scene, type Vector3,
} from "three";
import { LOGO_SILHOUETTES, LOGO_SIZE } from "../../logo-data.ts";
import type { QualityTier } from "../../quality.ts";
import { addCar } from "./car.ts";
import { CUES as C } from "./cues.ts";
import {
	BAR_END, BAR_Y, DRIFT, driftAt, splits, STEM_END, STEM_START, trackCamera, trackDistance, trackHeading,
	trackX, trackY, TURN_R, TURN_X, TURN_Y,
} from "./motion.ts";
import { mesh, type Uniforms } from "./studio.ts";

const SPARKS = { high: 900, medium: 450, low: 200 };
const SMOKE = { high: 90, medium: 50, low: 24 };
const SHUTTER = 0.011, HOLD = 0.12;
const EMBERS = 0.59, HEAT = 2.85, COOL_TIME = 0.5, TYRE_TIME = 0.35;
const SPARK_GAIN = 2.6, SMOKE_OPACITY = 0.14, FRAME_GAIN = 0.62;
/** Half the width of the road, and how brightly its paint answers the car's fire. */
const LANE = 1.5, PAINT = 0.42;
const PIXEL_ORDER = [5, 4, 1, 2, 3, 0, 6];

const number = (x: number) => x.toFixed(9);
const unit = (x: number) => (x - LOGO_SIZE / 2) / 100;
const shapes = LOGO_SILHOUETTES;

// Compile just the edges of the artwork. No rasterisation or distance
// transform on the CPU, and the same subpixel boundary at every zoom.
function polygon(name: string, shape: typeof shapes[number]): string {
	const points = shape.points.map(([x, y]) => `vec2(${number(unit(x))}, ${number(-unit(y))})`);
	return /* glsl */`
		float ${name}(vec2 p) {
			const vec2 corners[${points.length}] = vec2[](${points.join(", ")});
			float d = 1e4, side = 1.0;
			vec2 a = corners[${points.length - 1}];
			for (int i = 0; i < ${points.length}; i++) {
				vec2 b = corners[i], e = b - a, w = p - a;
				vec2 r = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
				d = min(d, dot(r, r));
				if ((a.y > p.y) != (b.y > p.y) && (w.x * e.y < w.y * e.x) == (e.y > 0.0)) side = -side;
				a = b;
			}
			return side * sqrt(d);
		}
	`;
}

const frames = shapes.filter(s => s.part === "frame");
const pixels = shapes.filter(s => s.part === "pixel");
const pixelLights = PIXEL_ORDER.map((id, i) => {
	const points = pixels[id]!.points;
	const [x, y] = points[0]!, [x1, y1] = points[2]!;
	const box = [unit(x), -unit(y1), unit(x1), -unit(y)].map(number).join(", ");
	return `dots += pixelLight(p, vec4(${box}), progress, ${number(0.65 + i * 0.051)}, px);`;
}).join("\n\t\t");

// Invert the same Hermite spans as trackDistance. Newton starts at the
// secant. Three fixed refinements place the axle well within one pixel.
const timing = /* glsl */`
	const float barEnd = ${BAR_END}, stemStart = ${STEM_START}, radius = ${TURN_R};
	const vec2 pivot = vec2(${TURN_X}, ${TURN_Y});
	float passed(float s, vec3 a, vec3 b) {
		float dt = b.x - a.x, h = b.y - a.y, u = (s - a.y) / h;
		float c1 = a.z * dt, c2 = 3.0 * h - (2.0 * a.z + b.z) * dt, c3 = (a.z + b.z) * dt - 2.0 * h;
		for (int i = 0; i < 3; i++) {
			float delta = a.y - s + u * (c1 + u * (c2 + u * c3));
			u -= delta / (c1 + u * (2.0 * c2 + 3.0 * u * c3));
		}
		return a.x + dt * u;
	}
	float birth(float s) {
		// One way out: Direct3D warns about functions that return early.
		float t = ${number(C.stemTo)} + (s - ${number(STEM_END)}) / ${number(splits[4][2])};
		if (s <= 0.0) t = ${number(C.barFrom)} + s / ${number(splits[0][2])};
		${splits.slice(1).map((row, i) =>
			`else if (s <= ${number(row[1])}) t = passed(s, vec3(${splits[i]!.map(number)}), vec3(${row.map(number)}));`).join("\n\t\t")}
		return t;
	}
`;

const noise = /* glsl */`
	float hash(vec2 p) {
		vec3 a = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
		a += dot(a, a.yzx + 33.33);
		return fract((a.x + a.y) * a.z);
	}
	float grain(vec2 p) {
		vec2 k = floor(p), u = fract(p);
		u = u * u * (3.0 - 2.0 * u);
		float a = mix(hash(k), hash(k + vec2(1, 0)), u.x);
		float b = mix(hash(k + vec2(0, 1)), hash(k + 1.0), u.x);
		float detail = 1.0 - smoothstep(0.46, 1.35, max(fwidth(p.x), fwidth(p.y)));
		return mix(0.5, mix(a, b, u.y), detail);
	}
`;

const groundVertex = /* glsl */`
	uniform vec2 viewSize;
	varying vec2 world;
	void main() {
		world = cameraPosition.xy + 0.5 * position.xy * viewSize;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 0.0, 1.0);
	}
`;

const groundFragment = /* glsl */`
	${timing}
	${noise}
	${polygon("letter", shapes.find(s => s.part === "t")!)}
	uniform vec4 axle;
	uniform float phase, edge;
	uniform vec2 viewSize, resolution;
	varying vec2 world;
	const vec3 red = vec3(1.0, 0.002, 0.006);
	const vec3 fire = vec3(1.0, 0.139, 0.009);
	float mask(float d, float px) {
		return 1.0 - smoothstep(-0.62 * px, 0.62 * px, d);
	}
	float tyre(float lateral, float px) {
		return mask(abs(abs(lateral) - 0.46) - 0.116, px);
	}
	// Two independent ages let the vertical pass reheat the crossing.
	vec3 scorch(float s, float left, float lateral, float age, float px, float stone) {
		float tread = tyre(lateral, px);
		vec2 st = vec2(s, lateral);
		float grooves = grain(st * vec2(1.9, 33.0));
		float cuts = grain(st * vec2(5.6, 87.0));
		float scrape = smoothstep(0.53, 0.81, cuts + 0.31 * (grooves - 0.5));
		float density = (0.07 + 0.42 * grooves * grooves + tread * (0.30 + 1.05 * grooves) + 1.25 * scrape) * stone;
		// Beside the tyres and where the marks begin the rubber is torn. The embers eat into the gaps until the letter is whole.
		float torn = grain(st * vec2(1.3, 21.0) + 7.0);
		float reach = min(smoothstep(0.0, 0.85, min(s, left) + 0.02), 1.0 - 0.75 * smoothstep(0.56, 0.74, abs(lateral)));
		float whole = smoothstep(${C.stemTo - 0.5}, ${C.traceTo - 0.1}, phase);
		density *= mix(smoothstep(0.0, 0.22, reach - 0.8 * torn), 1.0, max(tread * step(0.3, s), whole));
		density += 0.20 * whole * stone;
		float hot = 1.0 - smoothstep(0.0, ${COOL_TIME}, age);
		float white = 1.0 - smoothstep(0.006, 0.098, age);
		vec3 light = mix(red, fire, 0.34 * grooves * scrape) * ${EMBERS} + ${HEAT} * hot * hot * mix(fire, vec3(1.28, 0.96, 0.46), white);
		return density * light * smoothstep(-0.0006, 0.0006, age);
	}
	vec2 trail(float s, float lateral, float px) {
		float age = phase - birth(s);
		float rubber = tyre(lateral, px) * smoothstep(-0.001, 0.001, age);
		return rubber * vec2(1.0, 1.0 - smoothstep(0.0, ${TYRE_TIME}, age));
	}
	void main() {
		vec2 p = world, q = p - pivot;
		float px = viewSize.y / resolution.y;
		float stone = 0.43 + 0.71 * grain(p * 38.0) + 0.43 * grain(p * 83.0);
		float bar = barEnd + q.x, stem = stemStart - q.y;
		float across = p.y - ${BAR_Y}, down = q.x + radius;
		float d = letter(p);
		float barAge = phase - birth(bar), stemAge = phase - birth(stem);
		vec3 horizontal = scorch(bar, barEnd - bar, across, barAge, px, stone) * mask(0.48 - p.y, px);
		vec3 vertical = scorch(stem, 9.0, down, stemAge, px, stone) * mask(abs(p.x + 0.0775) - 0.7725, px);
		vec3 brand = mask(d, px) * max(horizontal, vertical);
		if (edge > 0.5) {
			gl_FragColor = vec4(brand * ${HOLD}, 1.0);
			return;
		}
		float angle = atan(q.x, -q.y + 0.000001);
		if (angle < -1.57079633) angle += 6.28318531;
		vec2 marks = max(trail(bar, across, px) * step(q.x, 0.0), trail(stem, down, px) * step(q.y, 0.0));
		marks = max(marks, trail(barEnd + radius * angle, length(q) - radius, px) * step(0.0, angle));
		// White lines all along the road, kerbs around the hairpin. They only exist in the car's light.
		float side = q.x < 0.0 ? abs(abs(across) - ${LANE}) : 9.0;
		if (q.y < 0.0 || q.x > 0.0) side = min(side, angle > 0.0 ? abs(abs(length(q) - radius) - ${LANE}) : 9.0);
		if (q.y > 0.0 && angle > 0.0) side = min(side, abs(abs(length(q) - radius) - ${LANE}));
		float beyond = abs(length(q) - radius) - ${LANE};
		float teeth = sin(angle * 21.0);
		float teethWidth = fwidth(q.x) * 21.0 / max(length(q), 0.4);
		float kerb = mask(abs(beyond - 0.22) - 0.15, px) * step(0.12, angle) * step(angle, 4.6);
		vec3 paint = vec3(0.92, 0.88, 0.80) * mask(side - 0.03, px);
		paint = mix(paint, mix(red * 0.9, vec3(0.92, 0.86, 0.78), smoothstep(-teethWidth, teethWidth, teeth)), kerb);
		float old = abs(abs(p.y + 0.33 * p.x - 0.022 * p.x * p.x + 1.4) - 0.47);
		float rubber = (1.0 - smoothstep(0.06, 0.18, old)) * grain(vec2(p.x * 0.46, old * 37.0));
		vec2 f = vec2(cos(axle.z), sin(axle.z));
		vec2 local = vec2(dot(p - axle.xy, f), dot(p - axle.xy, vec2(-f.y, f.x)));
		vec2 under = vec2(max(abs(local.x - 0.93) - 1.04, 0.0), local.y);
		float shade = 1.0 - 0.91 * (1.0 - smoothstep(0.26, 0.64, length(under)));
		vec2 poolUV = (local + vec2(0.32, 0.0)) * vec2(0.71, 1.12);
		float pool = exp(-1.26 * dot(poolUV, poolUV));
		float wet = grain(p * vec2(2.5, 7.5));
		vec3 road = vec3(0.0036, 0.0044, 0.0057) * (0.54 + wet) * (1.0 - 0.55 * rubber);
		vec2 away = p - axle.xy;
		road += paint * ${PAINT} * (0.012 + exp(-0.17 * dot(away, away))) * (0.55 + 0.45 * wet) * (1.0 - smoothstep(${C.stemFrom}, ${C.traceFrom}, phase));
		road *= 1.0 - 0.72 * marks.x;
		road += fire * pool * (0.08 + 0.34 * wet * wet);
		float spill = max(step(0.0, barAge) * smoothstep(0.13, 0.48, p.y), step(0.0, stemAge));
		road += red * exp(-7.5 * abs(d)) * 0.063 * spill * wet;
		road += mix(red, fire, marks.y) * (0.55 + wet) * marks.y * marks.y * mask(-d, px);
		vec3 c = (road * stone + brand) * shade;
		gl_FragColor = vec4(c, 1.0);
	}
`;

// The rest of the logo, on its own so that the driver can compile it beside the ground instead of after it.
const traceFragment = /* glsl */`
	${polygon("leftFrame", frames[0]!)}
	${polygon("rightFrame", frames[1]!)}
	uniform float phase;
	uniform vec2 viewSize, resolution;
	varying vec2 world;
	const vec3 red = vec3(1.0, 0.002, 0.006);
	float mask(float d, float px) {
		return 1.0 - smoothstep(-0.62 * px, 0.62 * px, d);
	}
	float pixelLight(vec2 p, vec4 box, float progress, float start, float px) {
		vec2 q = max(box.xy - p, p - box.zw);
		return mask(max(q.x, q.y), px) * smoothstep(start, start + 0.04, progress);
	}
	vec3 trace(vec2 p, float px) {
		float progress = clamp((phase - ${C.traceFrom}) / ${number(C.traceTo - C.traceFrom)}, 0.0, 1.0);
		// An angular sweep is continuous through the mitres of both paths.
		float left = leftFrame(p), right = rightFrame(p);
		float angle = atan(p.x, -p.y + 0.000001);
		float around = left < right ? mod(-angle + 6.283185, 6.283185) : angle;
		float along = (around - 0.26) / (left < right ? 3.26 : 1.56);
		float front = progress / 0.63 - along;
		float line = exp(-abs(front) * 83.0) * smoothstep(0.0, 0.02, progress);
		// White-hot at first, then only the rim keeps glowing, like a tube of gas.
		float inside = max(0.0, -min(left, right));
		float heat = exp(-3.4 * max(0.0, front));
		vec3 light = vec3(1.0, 0.86, 0.72) * ${FRAME_GAIN} * smoothstep(-0.01, 0.01, front)
			* (0.10 + 1.25 * exp(-11.0 * inside) + 1.5 * heat) + vec3(3.9, 3.3, 2.5) * line;
		float dots = 0.0;
		${pixelLights}
		return light * mask(min(left, right), px) + 0.95 * red * min(1.0, dots);
	}
	void main() {
		gl_FragColor = vec4(trace(world, viewSize.y / resolution.y), 1.0);
	}
`;

const particleVertex = /* glsl */`
	${timing}
	uniform float phase, sweep;
	uniform vec2 resolution, viewSize;
	varying vec2 uvLocal;
	varying vec3 energy;
	vec4 random4(float id) {
		vec4 a = fract((id + 0.17) * vec4(0.1031, 0.103, 0.0973, 0.1099));
		a += dot(a, a.wzxy + 33.33);
		return fract((a.xxyz + a.yzzw) * a.zywx);
	}
	void main() {
		vec4 seed = random4(float(gl_InstanceID));
		float side = seed.y < 0.5 ? -1.0 : 1.0;
		#ifdef PUFF
			float s = mix(barEnd, stemStart + 2.9, seed.x);
		#else
			// Six units between births exceeds the longest spark flight at full speed.
			float s = sweep - mod(sweep - seed.x * 6.0, 6.0);
		#endif
		float age = phase - birth(s);
		float turn = clamp((s - barEnd) / radius, 0.0, 4.71238898);
		vec2 origin = pivot + radius * vec2(sin(turn), -cos(turn))
			+ vec2(min(0.0, s - barEnd), -max(0.0, s - stemStart));
		float yaw = turn + ${number(DRIFT)} * pow(abs(sin(turn / 1.5)), 2.0);
		vec2 front = vec2(cos(yaw), sin(yaw)), left = vec2(-front.y, front.x);
		float fade = 1.0 - smoothstep(${C.traceFrom}, ${C.silence}, phase);
		uvLocal = position.xy;
		vec3 p;
		#ifdef PUFF
			float life = 0.28 + 0.32 * seed.w;
			float u = clamp(age / life, 0.0, 1.0);
			float size = (0.22 + 0.87 * u) * (0.79 + 0.54 * seed.z);
			vec2 outward = vec2(sin(turn), -cos(turn));
			p = vec3(origin + side * left * 0.46 + u * (outward * (0.64 + seed.z) - front * 0.42), 0.08 + 0.97 * u);
			p.xy += position.xy * size;
			energy = vec3(smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.13, 1.0, u)) * fade, seed.y * 71.0, u);
		#else
			float life = 0.067 + 0.117 * seed.w;
			float u = clamp(age / life, 0.0, 1.0);
			vec2 v = -front * (3.5 + 9.5 * seed.z) + side * left * (1.0 + 9.0 * abs(seed.y - 0.5));
			vec2 normal2 = normalize(vec2(-v.y, v.x));
			float width = max(0.005, 0.86 * viewSize.y / resolution.y);
			float flight = max(0.0, age - min(age, 0.012 + seed.y * 0.024) * (0.5 - 0.5 * position.x));
			p = vec3(origin + 0.23 * side * left + v * flight + normal2 * position.y * width,
				0.034 + 43.0 * flight * (life - flight));
			energy = mix(vec3(1.0, 0.82, 0.45), vec3(1.0, 0.085, 0.002), sqrt(u))
				* ${SPARK_GAIN} * fade * (1.0 - u * u) * (0.005 / width);
		#endif
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
		if (age < 0.0 || age >= life || fade <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
	}
`;

const sparkFragment = /* glsl */`
	varying vec2 uvLocal;
	varying vec3 energy;
	void main() {
		float line = (1.0 - abs(uvLocal.y)) * smoothstep(-1.0, 0.54, uvLocal.x);
		gl_FragColor = vec4(energy * line, 1.0);
	}
`;

const smokeFragment = /* glsl */`
	${noise}
	varying vec2 uvLocal;
	varying vec3 energy;
	void main() {
		vec2 q = uvLocal * 1.83 + vec2(energy.y, energy.z);
		float curl = grain(q) + 0.48 * grain(2.7 * q + 3.4) + 0.24 * grain(6.3 * q);
		float r = length(uvLocal);
		float density = (1.0 - smoothstep(0.11, 1.0, r)) * smoothstep(0.28, 1.3, curl);
		vec3 lit = mix(vec3(0.26, 0.25, 0.28), vec3(1.32, 0.21, 0.046), (1.0 - energy.z) * (1.0 - r));
		gl_FragColor = vec4(lit, ${SMOKE_OPACITY} * density * energy.x);
	}
`;

function quads(count: number): InstancedBufferGeometry {
	const g = new InstancedBufferGeometry();
	g.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	g.instanceCount = count;
	return g;
}

export function buildTrack(u: Uniforms, tier: QualityTier) {
	const scene = new Scene();
	mesh(scene, new PlaneGeometry(2, 2), u, groundVertex, groundFragment);
	const rest = mesh(scene, new PlaneGeometry(2, 2), u, groundVertex, traceFragment, {
		transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending,
	});
	rest.renderOrder = -1;
	addCar(scene, u);
	mesh(scene, quads(SPARKS[tier]), u, particleVertex, sparkFragment, {
		transparent: true, depthWrite: false, blending: AdditiveBlending,
	});
	mesh(scene, quads(SMOKE[tier]), u, particleVertex, smokeFragment, {
		transparent: true, depthWrite: false, defines: { PUFF: 1 },
	}).renderOrder = 1;
	return { scene, rest };
}

export function trackAt(u: Uniforms, t: number, eye: Vector3): void {
	const time = Math.min(t, C.silence);
	const s = trackDistance(time), drift = driftAt(s);
	u.phase.value = time;
	u.sweep.value = s;
	u.axle.value.set(trackX(s), trackY(s), trackHeading(s) + drift, drift);
	u.edge.value = t >= C.silence ? 1 : 0;
	u.key.value.set(1.85, 0.37, 2.38);
	u.fill.value.set(0, 2.25, 0.86);
	u.rim.value.set(-1.1, 0, 0.67);
	// Ground motion is translation plus uniform expansion about screen centre.
	const delta = u.shutter.value;
	trackCamera(delta, time - SHUTTER);
	delta.sub(eye);
	delta.z /= eye.z;
}
