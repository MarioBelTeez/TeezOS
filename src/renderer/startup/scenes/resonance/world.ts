import { BufferAttribute, BufferGeometry } from "three";
import { FLOOR } from "./motion.ts";

const GRID_PITCH = 0.92;
const GRID_GAIN = 0.0085;
const MIRROR_GAIN = 0.31;
const WAVE_GAIN = 0.2;
const CAUSTIC_GAIN = 0.16;
const BEAM_GAIN = 0.87;
const LAMP_GAIN = 0.36;

export const fieldVertex = /* glsl */`
	uniform mat4 inverseProjection, cameraWorld;
	varying vec3 direction;
	varying vec2 vUv;
	void main() {
		vUv = 0.5 + 0.5 * position.xy;
		vec4 ray = inverseProjection * vec4(position.xy, 1.0, 1.0);
		direction = mat3(cameraWorld) * ray.xyz;
		gl_Position = vec4(position.xy, 0.0, 1.0);
	}
`;

export const fieldFragment = /* glsl */`
	varying vec3 direction;
	varying vec2 vUv;
	uniform vec4 rings[5], pools[3];
	uniform vec3 backdrop;
	uniform float environment, chord;
	uniform sampler2D mirrorMap;
	uniform vec2 resolution;

	float grid(vec2 p, vec2 footprint) {
		vec2 d = abs(fract(p + 0.5) - 0.5) / max(footprint, vec2(0.0001));
		vec2 lines = (1.0 - smoothstep(vec2(0.28), vec2(1.18), d))
			* (1.0 - smoothstep(vec2(0.095), vec2(0.47), footprint));
		return max(lines.x, lines.y);
	}

	vec3 caustic(vec4 origin, vec2 floorPoint) {
		vec2 delta = floorPoint - origin.xy;
		vec2 q = vec2(dot(delta, origin.zw), dot(delta, vec2(-origin.w, origin.z)));
		float along = q.x * 0.29;
		float folded = q.y - 0.42 * along * along + 0.16 * sin(q.x * 1.73);
		vec3 fringe = folded + vec3(-0.105, 0.0, 0.12);
		float second = folded + 0.48 - 0.27 * along;
		return exp(-1.4 * along * along) * (exp(-fringe * fringe * 21.0)
			+ 0.31 * exp(-second * second * 12.0) + 0.12 * exp(-folded * folded * 0.88));
	}

	void main() {
		vec3 ray = normalize(direction);
		float key = max(0.0, dot(ray, normalize(vec3(-0.24, 0.082, -1.0))));
		float veil = pow(key, 24.0) * (0.76 + 0.24 * smoothstep(-0.22, 0.18, ray.y - ray.x * 0.43));
		vec3 sky = mix(vec3(0.0015, 0.003, 0.017), vec3(0.008, 0.003, 0.034), smoothstep(-0.16, 0.39, ray.x));
		sky += vec3(0.005, 0.0145, 0.048) * veil * (0.45 + 0.55 * smoothstep(0.34, -0.06, ray.y)) * (0.76 + 0.44 * chord);
		float range = (cameraPosition.y - (${FLOOR.toFixed(1)})) / max(0.012, -ray.y);
		vec2 p = cameraPosition.xz + ray.xz * range;
		vec2 cell = p / ${GRID_PITCH};
		vec2 footprint = fwidth(cell);
		if (range < 108.0) {
			float plane = 1.0 - smoothstep(46.0, 108.0, range);
			float lines = grid(cell, footprint) + 0.7 * grid(cell / 8.0, footprint / 8.0);
			float ringsLight = 0.0;
			vec3 waves = vec3(0.0);
			for (int i = 0; i < 5; i++) {
				vec4 ring = rings[i];
				float d = length(p - ring.xy) - ring.z;
				float width = max(0.3, 0.85 * length(footprint));
				float crest = exp(-abs(d) / width) * ring.w;
				float tail = exp(-abs(d + 0.65) * 0.98) * ring.w;
				ringsLight += 0.8 * tail + crest;
				vec3 tint = i == 1 || i == 3 ? vec3(0.55, 0.42, 1.0) : vec3(0.36, 0.7, 1.0);
				waves += (crest + tail * 0.16) * tint;
			}
			vec3 base = vec3(0.0016, 0.0023, 0.009) + vec3(0.002, 0.006, 0.018) * veil;
			base += vec3(0.19, 0.42, 1.0) * lines * (${GRID_GAIN} * (0.73 + chord) + 0.13 * ringsLight)
				* smoothstep(10.0, 26.0, range);
			base += waves * ${WAVE_GAIN};
			vec3 focus = caustic(pools[0], p) + caustic(pools[1], p) + caustic(pools[2], p);
			base += focus * vec3(0.42, 0.68, 1.0) * ${CAUSTIC_GAIN} * (0.7 + 0.58 * chord);
			#ifdef MIRROR
				// Alpha carries actual height off the glass floor. A blurred
				// lookup gives empty texels near silhouettes a footprint too.
				float h = textureLod(mirrorMap, vUv, 2.7).a;
				float lod = max(0.5, 1.35 + 4.3 * h + log2(resolution.y / 1080.0));
				vec2 d = vec2(0.0, exp2(lod) / resolution.y);
				vec3 bounced = 0.5 * textureLod(mirrorMap, vUv, lod).rgb
					+ 0.25 * (textureLod(mirrorMap, vUv - d, lod).rgb + textureLod(mirrorMap, vUv + d, lod).rgb);
				base += bounced * ${MIRROR_GAIN} * (1.0 - 0.68 * h);
			#endif
			sky = mix(sky, base, plane);
		}
		gl_FragColor = vec4(mix(backdrop, sky, environment), 1.0);
	}
`;

// Both lamps and links are small camera-facing ribbons. Geometry bounds
// their cost even when a beam stretches all the way across the frame.
const lamps = [
	[-44, 3, -57, 0.76], [-42.9, 3, -57, 0.44], [-39, 3, -57, 0.39],
	[-26, -4, -37, 0.58], [-24, -4, -37, 0.4], [-23.2, -4, -37, 0.35],
	[-12, 0.7, -48, 0.92], [-10.3, 0.7, -48, 0.38], [-9, 0.7, -48, 0.46],
	[6, 7.4, -62, 0.65], [8, 7.4, -62, 0.46], [20, -2.3, -42, 0.83],
	[22.6, -2.3, -42, 0.41], [35, 1.8, -58, 0.74], [36.8, 1.8, -58, 0.38],
] as const;

export function lightGeometry(): BufferGeometry {
	const position: number[] = [], source: number[] = [];
	for (let i = -4; i < lamps.length; i++) {
		for (const k of [0, 1, 2, 2, 1, 3]) {
			position.push(k % 2, k < 2 ? -1 : 1, i);
			source.push(...(lamps[i] ?? [0, 0, 0, 0]));
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
	geometry.setAttribute("source", new BufferAttribute(new Float32Array(source), 4));
	return geometry;
}

export const lightVertex = /* glsl */`
	attribute vec4 source;
	uniform vec4 links[5];
	uniform vec2 resolution;
	varying vec2 coord;
	varying float intensity, indexOfLight;
	void main() {
		coord = position.xy;
		indexOfLight = position.z;
		if (position.z < 0.0) {
			int i = int(-position.z) - 1;
			vec4 a = projectionMatrix * viewMatrix * vec4(links[i].xyz, 1.0);
			vec4 b = projectionMatrix * viewMatrix * vec4(links[i+1].xyz, 1.0);
			vec2 axis = (b.xy/b.w - a.xy/a.w) * resolution;
			vec2 crossAxis = vec2(-axis.y, axis.x) / max(0.01, length(axis));
			float width = max(5.4, resolution.y * 0.0058);
			gl_Position = mix(a, b, position.x);
			gl_Position.xy += crossAxis * position.y * width * 2.0 / resolution * gl_Position.w;
			intensity = links[i].w;
		} else {
			vec4 p = viewMatrix * vec4(source.xyz, 1.0);
			coord.x = coord.x * 2.0 - 1.0;
			p.xy += coord * source.w;
			gl_Position = projectionMatrix * p;
			intensity = source.w * 0.58;
		}
	}
`;

export const lightFragment = /* glsl */`
	varying vec2 coord;
	varying float intensity, indexOfLight;
	uniform float environment;
	void main() {
		vec3 light;
		if (indexOfLight < 0.0) {
			float split = smoothstep(0.34, 0.92, coord.x);
			vec3 d = coord.y + split * vec3(0.46, 0.0, -0.46);
			light = exp(-d * d * 34.0) + 0.09 * exp(-coord.y * coord.y * 3.6);
			light *= ${BEAM_GAIN} * smoothstep(0.0, 0.06, coord.x) * (1.0 - smoothstep(0.89, 1.0, coord.x));
		} else {
			float r = dot(coord, coord);
			light = mix(vec3(0.16, 0.62, 1.0), vec3(1.0, 0.64, 0.41), step(0.7, fract(indexOfLight * 0.38)));
			light *= ${LAMP_GAIN} * (1.0 - smoothstep(0.05, 0.41, r) + 0.22 * exp(-3.5 * r));
		}
		gl_FragColor = vec4(light * intensity * environment, 1.0);
	}
`;
