import { BufferAttribute, BufferGeometry, DoubleSide, Scene } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { bank, EYE, gearAt, heading, liftAt, roadX, roadZ, speedAt, surge, travel } from "./motion.ts";
import { Parts } from "./parts.ts";
import { mesh, studio, type Uniforms } from "./studio.ts";

const WALL = 5.25, SPRING = 3.12, ARCH = 2.92;
const PITCH = 7.6, RIB = 0.075;
const GANTRY = 10.6, HEIGHT = 3.55, SPACING = 1.61;
const LENS = 0.636, LED = 0.085;
const WHITE_WIDTH = 0.074, RED_WIDTH = 0.049;
const SHUTTER = 0.014;

function track(): BufferGeometry {
	const points: number[] = [], section: number[] = [], indices: number[] = [];
	// Duplicate the floor seam so no wall shading bleeds onto the road.
	const half = [[WALL - 0.26, 0], [WALL - 0.15, 0.035], [WALL - 0.035, 0.15], [WALL, 0.26]];
	for (let i = 0; i <= 14; i++) {
		const a = i * Math.PI / 28;
		half.push([WALL - ARCH + ARCH * Math.cos(a), SPRING + ARCH * Math.sin(a)]);
	}
	const profile = [...half, ...half.slice().reverse().map(([x, y]) => [-x!, y!]),
		[-WALL + 0.26, 0], [WALL - 0.26, 0]];
	const stride = profile.length;
	for (let j = -1; j * PITCH < travel(C.track) + 145; j++) {
		for (const [dz, inset] of [[0, 1], [0.11, 1], [0.16, 0.86], [0.21, 0.14], [0.27, 0],
			[2.5, 0], [5.1, 0], [PITCH - 0.27, 0], [PITCH - 0.21, 0.14], [PITCH - 0.16, 0.86], [PITCH - 0.11, 1]] as const) {
			const s = j * PITCH + dz, yaw = heading(s), roll = bank(s);
			for (let k = 0; k < stride; k++) {
				const floor = k >= stride - 2;
				const [a, b] = profile[k]!;
				const cut = floor ? 0 : RIB * inset * Math.min(1, b! * 2);
				const x = a! - Math.sign(a!) * cut * Math.min(1, Math.abs(a!) / WALL);
				const y = b! - cut * Math.max(0, (b! - SPRING) / ARCH);
				const side = x * Math.cos(roll) + y * Math.sin(roll);
				const v = points.length / 3;
				points.push(roadX(s) + side * Math.cos(yaw), y * Math.cos(roll) - x * Math.sin(roll), roadZ(s) + side * Math.sin(yaw));
				section.push(a!, b!, s, floor ? -1 : inset);
				if (v >= stride && k !== 0 && k !== stride - 2) indices.push(v - stride - 1, v - stride, v, v - stride - 1, v, v - 1);
			}
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
	geometry.setAttribute("section", new BufferAttribute(new Float32Array(section), 4));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	return geometry;
}

function gantry(): BufferGeometry {
	const parts = new Parts();
	parts.add(new RoundedBoxGeometry(10.46, 1.98, 0.54, 3, 0.14).translate(0, HEIGHT, -GANTRY - 0.34), 0);
	for (const x of [-4.8, 4.8]) parts.add(new RoundedBoxGeometry(0.42, 5.4, 0.71, 2, 0.072).translate(x, 2.7, -GANTRY - 0.46), 0);
	for (let i = 0; i < 5; i++) {
		const x = (i - 2) * SPACING;
		parts.lathe([[0.57, 0.01], [0.625, 0.19], [0.65, 0.23], [0.674, 0.24], [0.707, 0.23],
			[0.724, 0.21], [0.74, 0.06], [0.77, 0.02], [0.78, -0.1]], 1, i, x, HEIGHT, -GANTRY);
		parts.lathe([[0, 0.228], [0.21, 0.224], [0.38, 0.215], [0.53, 0.19], [LENS, 0.155]], 2, i, x, HEIGHT, -GANTRY);
	}
	return parts.build();
}

const signals = /* glsl */`
	uniform float lamps[5], signal;
	// The eye finds green much brighter than red, so it gets less power.
	const vec3 green = vec3(0.0, 0.62, 0.10);
	const float spacing = ${SPACING}, gantry = ${GANTRY}, height = ${HEIGHT};
`;

const trackVertex = /* glsl */`
	attribute vec4 section;
	varying vec4 q;
	varying vec3 p, n;
	void main() {
		q = section;
		p = position;
		n = normal;
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;

const trackFragment = /* glsl */`
	${studio}
	${signals}
	uniform vec4 drive, shift;
	uniform float now;
	varying vec4 q;
	varying vec3 p, n;
	const float wall = ${WALL}, pitch = ${PITCH};
	float streak(float d, float width, float blur) {
		return stripe(d, width, blur) + 0.081 * exp(-abs(d) * 5.5);
	}
	// Integral of a periodic rectangular lamp, including whole periods.
	float exposure(float s, float width) {
		return floor(s / pitch) * width + min(mod(s, pitch), width);
	}
	void main() {
		float ahead = max(0.0, q.z - drive.x);
		float speed = drive.y, go = drive.z;
		float amber = shift.x * (1.0 - shift.y), top = shift.y;
		float clutch = shift.z, swell = shift.w;
		float shutter = max(0.025, speed * ${SHUTTER} + fwidth(q.z));
		float spanLight = 1.12 + 1.6 * go + 1.6 * swell;
		float sequence = (exposure(q.z + 0.5 * shutter, spanLight) - exposure(q.z - 0.5 * shutter, spanLight)) / shutter;
		float seam = (exposure(q.z + 0.18 + 0.5 * shutter, 0.36) - exposure(q.z + 0.18 - 0.5 * shutter, 0.36)) / shutter;
		vec3 v = normalize(cameraPosition - p);
		vec3 N = normalize(n) * (gl_FrontFacing ? 1.0 : -1.0);
		vec3 ray = reflect(-v, N);
		vec3 coat = studio(p - cameraPosition, ray);
		vec3 mainLight = mix(ice, vec3(1.0, 0.012, 0.003), amber);
		mainLight = mix(mainLight, red, clutch * 0.84);
		vec3 rail = mix(mix(red, vec3(1.0, 0.21, 0.012), amber), ice * 0.76, top);
		float power = (0.095 + 0.905 * go) * (1.0 - 0.55 * clutch + 0.31 * swell) * (1.0 - 0.22 * seam);
		float x = abs(q.x);
		vec3 base, lights;
		if (q.w < -0.5) {
			// Follow the reflected sight line to the two rails in the local cross-section.
			float ripple = 0.011 * filteredWave(71.0 * q.x + 1.3 * q.z) + 0.023 * filteredWave(28.0 * q.x - 0.73 * q.z);
			float hit = ${EYE} * (wall / max(x, 0.13) - 1.0) + ripple;
			float rough = 0.045 + 0.003 * ahead;
			lights = mainLight * 0.19 * streak(hit - 2.74, 0.11, rough * 3.5)
				+ rail * 0.37 * streak(hit - 0.51, 0.072, rough);
			base = ice * (0.003 + 0.004 * seam);
			base += ice * 0.024 * stripe(x - 3.89, 0.034, 0.016);
			base += mainLight * power * (0.012 + 0.03 * sequence) * smoothstep(1.2, 4.8, x);
			// The ceiling lamps, seen again in the wet floor.
			lights += mainLight * 0.13 * sequence * (1.0 - smoothstep(0.25, 1.5, x + 9.0 * ripple));
			if (drive.x < gantry) {
				float z = gantry - drive.x;
				float mirrored = z * ${EYE} / (height + ${EYE});
				for (int i = 0; i < 5; i++) {
					float dx = q.x - (float(i) - 2.0) * spacing * ahead / max(z, 0.01) + ripple;
					float glint = exp(-sq(dx / 0.23) - sq((ahead - mirrored) / 4.6));
					float pool = 1.0 / (1.0 + sq((q.x - (float(i) - 2.0) * spacing) * 0.72) + sq((q.z - gantry) * 0.32));
					base += mix(red, green, signal) * lamps[i] * (0.39 * glint + 0.055 * pool);
				}
			}
		} else {
			float y = q.y;
			float dark = 0.18 + 0.39 * seam + 0.12 * sequence;
			base = carbon(vec2(q.z, y + x), N, v, coat) * dark;
			base += ice * (0.005 + 0.043 * seam) * (0.3 + 0.7 * abs(N.y));
			base *= 1.0 - 0.63 * stripe(y - 1.37, 0.022, 0.009);
			lights = mainLight * (2.0 + 0.4 * sequence) * streak(y - 2.74, ${WHITE_WIDTH}, 0.022)
				+ rail * 1.54 * streak(y - 0.51, ${RED_WIDTH}, 0.017);
			lights += rail * (0.023 + 0.14 * sequence) * stripe(x - 3.57, 0.044, 0.024) * step(4.0, y);
			// Lamps across the ceiling rush past; their light runs down the walls.
			lights += mainLight * 0.55 * sequence * (1.0 - smoothstep(0.85, 1.25, x)) * step(4.0, y);
			lights += mainLight * (0.028 + 0.05 * sequence) * exp(-abs(y - 2.74) * 0.9) + rail * 0.05 * exp(-abs(y - 0.51) * 1.6);
			if (drive.x < gantry) for (int i = 0; i < 5; i++) {
				vec3 delta = vec3(q.x - (float(i) - 2.0) * spacing, y - height, (q.z - gantry) * 0.61);
				base += mix(red, green, signal) * lamps[i] * (0.05 + 2.2 * dark * abs(N.y) + 1.6 * seam) * 0.3 / (1.0 + 0.8 * dot(delta, delta));
			}
			float mist = filteredWave(y * 36.0 + 0.09 * q.z - now * 2.5) * filteredWave(y * 17.0 - 0.2 * q.z);
			base += ice * 0.021 * pow(max(0.0, mist), 4.0) * (1.0 - go);
		}
		float fog = exp(-ahead * (0.019 - 0.008 * go)) * (1.0 - smoothstep(86.0, 128.0, ahead));
		gl_FragColor = vec4(fog * (base * (1.0 - drive.w) + lights * power * (1.0 - 0.88 * drive.w)), 1.0);
	}
`;

const lampVertex = /* glsl */`
	attribute vec2 part;
	varying vec2 id;
	varying vec3 p, n;
	void main() {
		id = part;
		p = position;
		n = normal;
		gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
	}
`;

const lampFragment = /* glsl */`
	${studio}
	${signals}
	varying vec2 id;
	varying vec3 p, n;
	void main() {
		vec3 N = normalize(n) * (gl_FrontFacing ? 1.0 : -1.0);
		vec3 v = normalize(cameraPosition - p);
		vec3 spec = studio(p - vec3(0.0, height, -gantry), reflect(-v, N));
		float on = lamps[int(id.y + 0.5)];
		vec2 d = p.xy - vec2((id.y - 2.0) * spacing, height);
		float r = length(d);
		vec3 c = 0.003 * ice + spec * 0.036;
		if (id.x > 1.5) {
			vec2 st = d / ${LED};
			vec2 cell = vec2(1.0, 1.73205);
			float dist = min(length(mod(st, cell) - cell * 0.5), length(mod(st + cell * 0.5, cell) - cell * 0.5));
			float resolved = 1.0 - smoothstep(0.25, 0.9, length(fwidth(st)));
			float die = mix(0.38, 1.0 - smoothstep(0.23, 0.45, dist), resolved);
			float lens = 1.0 - smoothstep(0.56, 0.64, r);
			c += vec3(0.034, 0.002, 0.004) * (0.28 + die) + 0.064 * spec;
			c += mix(red, green, signal) * on * lens * (0.2 + 1.5 * die) * (1.15 - 0.6 * r)
				+ mix(vec3(0.14, 0.019, 0.003), vec3(0.05, 0.16, 0.04), signal) * on * die;
			c += ice * 0.059 * stripe(r - 0.59, 0.009, 0.006);
		} else if (id.x > 0.5) {
			c += spec * 0.22 + ice * 0.068 * stripe(r - 0.70, 0.012, 0.007);
			c += mix(red, green, signal) * 0.25 * on * exp(-24.0 * abs(r - 0.635));
		} else {
			for (int i = 0; i < 5; i++) {
				float gap = length(p.xy - vec2((float(i) - 2.0) * spacing, height));
				c += mix(red, green, signal) * 0.075 * lamps[i] * exp(-5.0 * abs(gap - 0.72));
			}
		}
		gl_FragColor = vec4(c, 1.0);
	}
`;

export function buildTunnel(u: Uniforms) {
	const scene = new Scene();
	mesh(scene, track(), u, trackVertex, trackFragment, { side: DoubleSide });
	const bridge = mesh(scene, gantry(), u, lampVertex, lampFragment, { side: DoubleSide });
	return { scene, bridge };
}

export function tunnelAt(u: Uniforms, t: number): boolean {
	const a = C.gears[0], b = C.gears[1], s = travel(t);
	u.drive.value.set(s, speedAt(t), smooth(t, C.launch, C.launch + 0.37), smooth(t, C.track - 0.19, C.track));
	u.shift.value.set(gearAt(t, a), gearAt(t, b), liftAt(t, a) + liftAt(t, b), surge(t, a) + surge(t, b));
	u.key.value.set(-2.85 + 1.15 * span(t, C.grid, C.launch), 1.7, 5.5);
	u.fill.value.set(0, 4.5, 1.5);
	u.rim.value.set(5.1, 0, 0.6);
	u.signal.value = t < C.launch ? 0 : 1;
	for (let i = 0; i < 5; i++) u.lamps.value[i] = smooth(t, C.lights[i]!, C.lights[i]! + 0.017);
	return s < GANTRY + 1.1;
}
