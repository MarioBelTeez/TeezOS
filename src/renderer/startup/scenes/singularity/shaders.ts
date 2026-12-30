import { CUES as C } from "./cues.ts";
import { CORE_FROM, FRONT_WIDTH, REVEAL_DELAY } from "./motion.ts";
import { path, rotateLogo } from "./path.ts";

// Diameters and shutter limits in pixels on a 1080-line picture.
const SMALLEST = 1.15;
const SIZE_RANGE = 2.5;
const MIN_SUPPORT = 2.3;
const MAX_TRAIL = 110;
const FIELD_LIGHT = 1.5;
const DISC_LIGHT = 1.15;
const BIRTH_LIGHT = 0.8;
/** How much more light the rare large specks have, and the ones near the centre. */
const RARE_LIGHT = 9;
const CORE_LIGHT = 14;
const LANDED_LIGHT = 0.76;
const EDGE_LIGHT = 1.15;
const SHEEN_LIGHT = 0.32;

const front = /* glsl */`
	float surface(float elapsed) {
		return smoothstep(${REVEAL_DELAY}, ${REVEAL_DELAY + FRONT_WIDTH}, elapsed);
	}
`;

export const dustVertex = /* glsl */`
	attribute vec4 field, orbit, launch, goal, ink;
	uniform vec4 flow, priorFlow, disc, priorDisc, pose, priorPose;
	uniform vec2 resolution;
	uniform float now, prior, eyeZ, priorZ, priorZoomRatio, density, ember, looseLight;
	varying vec3 light;
	varying vec3 capsule;
	${path}
	${front}

	// Linear values. Nothing here is white: the grading makes it so where enough light adds up.
	vec3 spectrum(float heat) {
		vec3 red = mix(vec3(0.195, 0.00182, 0.00651), vec3(0.807, 0.0, 0.02624), smoothstep(0.0, 0.54, heat));
		red = mix(red, vec3(1.0, 0.0685, 0.107), smoothstep(0.54, 0.92, heat));
		red = mix(red, vec3(1.0, 0.3, 0.235), smoothstep(0.9, 1.2, heat));
		return mix(red, vec3(1.0, 0.86, 0.84), 0.8 * step(1.0, ink.w));
	}

	void main() {
		float scale = resolution.y / 1080.0;
		if (gl_InstanceID == 0 && now >= ${CORE_FROM} && now <= ${C.burst.toFixed(3)}) {
			// Once unresolved, integrate the core once instead of adding 110k
			// contributions into the same half-float pixels.
			float diameter = max(3.5, scale * (5.0 + 4.5 * ember));
			capsule = vec3(position.xy, 0.0);
			light = mix(vec3(0.73, 0.005, 0.021), vec3(7.2, 4.4, 4.3), ember) * smoothstep(${CORE_FROM}, 2.77, now);
			gl_Position = vec4(position.xy * diameter / resolution, 0.0, 1.0);
			return;
		}
		vec3 p = pathAt(now, flow, disc, pose);
		if (now < ${C.burst.toFixed(3)} && dot(p, p) < 0.000001) {
			gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
			return;
		}
		vec3 q = pathAt(prior, priorFlow, priorDisc, priorPose);
		float depth = max(0.5, eyeZ - p.z);
		float focal = 0.5 * resolution.y * projectionMatrix[1][1];
		vec2 head = focal * p.xy / depth;
		vec2 delta = head - focal * priorZoomRatio * q.xy / max(0.5, priorZ - q.z);
		float travel = length(delta);
		vec2 axis = travel > 0.0001 ? delta / travel : vec2(1.0, 0.0);
		float trail = min(travel, ${MAX_TRAIL.toFixed(1)} * scale);
		bool returning = goal.w > 0.0;
		float lands = landing();
		float seat = returning ? smoothstep(lands - 0.07, lands, now) : 0.0;
		float proximity = exp(-0.24 * length(p));
		float speed = smoothstep(0.0, 24.0 * scale, travel);
		float heat = 0.12 + 0.34 * speed + 0.98 * proximity;
		vec3 tint = spectrum(heat);
		float power;
		if (now < ${C.burst.toFixed(3)}) {
			float start = ${C.wake} + 0.32 * (field.z + 60.0) / 90.0;
			power = smoothstep(start, start + 0.31, now) * mix(${FIELD_LIGHT}, ${DISC_LIGHT}, flow.x);
			// The approaching side has positive z velocity after inclination.
			power *= 1.0 + 0.41 * flow.x * (p.z - q.z) / max(0.001, length(p - q));
			float radius = length(p);
			float falling = min(1.0, radius / orbit.x);
			power *= mix(1.0, falling * (0.39 + 0.61 * falling), smoothstep(1.8, 2.53, now));
			power *= smoothstep(0.0, 0.55, radius);
			// White only where it is truly bright.
			power *= 1.0 + flow.x * ${CORE_LIGHT.toFixed(1)} * proximity * proximity;
		} else {
			power = ${BIRTH_LIGHT} * smoothstep(0.0, 0.4, flow.w) * (1.0 + 1.6 * exp(-14.0 * (now - ${C.burst.toFixed(3)})));
			if (returning) {
				tint = mix(tint, ink.rgb, seat);
				power = mix(power, ${LANDED_LIGHT}, seat) * (1.0 - surface(now - goal.w));
			} else power *= looseLight;
		}

		power *= mix(0.55 + ${RARE_LIGHT.toFixed(1)} * launch.w, 1.0, seat);
		float unfocused = 1.0 - smoothstep(11.0, 29.0, depth);
		float size = mix(${SMALLEST} + ${SIZE_RANGE} * launch.w, 1.74 + 0.6 * launch.w, seat);
		float nominal = size * scale * density * sqrt(40.0 / depth);
		float diameter = max(${MIN_SUPPORT}, nominal + scale * 10.0 * unfocused);
		// Integral of (1-r^2)^2 over a disc is pi/3, across a strip 16/15.
		// Pay for the minimum width, defocus and the extra strip area only once.
		float energy = nominal * nominal / (diameter * (diameter + 2.03718 * trail));
		light = tint * power * energy * (1.0 - 0.67 * unfocused);
		vec2 local = position.xy * vec2(diameter + trail, diameter) * 0.5;
		capsule = vec3(local * (2.0 / diameter), trail / diameter);
		vec2 pixel = head - axis * (0.5 * trail) + axis * local.x + vec2(-axis.y, axis.x) * local.y;
		vec4 clip = projectionMatrix * vec4(p.xy, -depth, 1.0);
		// The last grains sit just above the face while it takes over their light.
		gl_Position = vec4(2.0 * pixel / resolution, clip.z / clip.w - 0.00015 * seat, 1.0);
	}
`;

export const dustFragment = /* glsl */`
	varying vec3 light;
	varying vec3 capsule;
	void main() {
		// A comet: full at its head, thinner and fainter along its tail. A still speck stays round.
		float along = clamp((capsule.x + capsule.z + 1.0) / (2.0 * capsule.z + 2.0), 0.0, 1.0);
		float moving = capsule.z / (capsule.z + 1.0);
		vec2 d = vec2(max(abs(capsule.x) - capsule.z, 0.0), capsule.y / mix(1.0, 0.3 + 0.7 * along, moving));
		float a = max(0.0, 1.0 - dot(d, d));
		gl_FragColor = vec4(light * a * a * mix(1.0, 3.2 * along * along * along, moving), 1.0);
	}
`;

export const logoVertex = /* glsl */`
	attribute float landing;
	uniform vec4 pose;
	varying float stamp;
	varying vec3 paint, localPoint, facing;
	${rotateLogo}
	void main() {
		stamp = landing;
		localPoint = position;
		facing = artwork(normal, pose);
		#ifdef FACES
			paint = color;
		#else
			paint = vec3(0.004025);
		#endif
		gl_Position = projectionMatrix * modelViewMatrix * vec4(artwork(position, pose), 1.0);
	}
`;

export const logoFragment = /* glsl */`
	uniform float now, finish, sweep, sheen;
	uniform vec3 backdrop;
	varying float stamp;
	varying vec3 paint, localPoint, facing;
	${front}
	void main() {
		if (finish == 0.0) {
			gl_FragColor = vec4(paint, 1.0);
			return;
		}
		float age = now - stamp;
		float solid = surface(age);
		float edge = smoothstep(0.071, ${REVEAL_DELAY}, age) * (1.0 - solid);
		if (solid + edge <= 0.0) discard;
		vec3 base = paint;
		#ifdef FACES
			float distanceToLine = localPoint.x - 0.31 * localPoint.y - sweep;
			float glint = exp(-12.0 * distanceToLine * distanceToLine);
			float facet = clamp(0.54 + 0.92 * facing.x + 0.39 * facing.y, 0.08, 1.0);
			base += vec3(1.0, 0.86, 0.86) * ${SHEEN_LIGHT} * sheen * glint * facet;
			base += edge * ${EDGE_LIGHT} * vec3(1.0, 0.26, 0.27);
		#else
			base += vec3(0.22, 0.009, 0.017) * (1.0 - abs(facing.z)) * (1.0 - smoothstep(3.45, 3.62, now));
		#endif
		gl_FragColor = vec4(mix(backdrop, base, solid) + edge * vec3(0.42, 0.033, 0.048), 1.0);
	}
`;
