import { Vector3, Vector4, type BufferGeometry } from "three";
import { mix, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { discTurn, FALL, FALL_SPREAD, flowAt, logoTurn, OUTER_RADIUS } from "./motion.ts";

const CURL = 0.39;
const HOOK = 1.08;
const LANDING_SPREAD = 0.19;
const FLIGHT_HOME = 0.2;
/** None turns back before the burst has thrown it out. */
const HOME_FROM = C.burst + 0.03;
const FALL_END = C.point - FALL_SPREAD;

// Each shutter sample gets its own pose. The same sine/cosine pairs also
// rotate the actual artwork, so a landed speck cannot slide across a face.
export const rotateLogo = /* glsl */`
	vec2 turn(vec2 p, vec2 cs) {
		return vec2(cs.x * p.x - cs.y * p.y, cs.y * p.x + cs.x * p.y);
	}
	vec3 artwork(vec3 p, vec4 pose) {
		p.yz = turn(p.yz, pose.xy);
		p.zx = turn(p.zx, pose.zw);
		return p;
	}
`;

export const path = /* glsl */`
	${rotateLogo}
	// Each speck lands in its own time, ahead of the surface that closes over it.
	float landing() {
		return goal.w - ${LANDING_SPREAD} * fract(ink.w);
	}
	vec3 pathAt(float t, vec4 flow, vec4 disc, vec4 pose) {
		if (t >= ${C.burst.toFixed(3)}) {
			float home = goal.w < 0.0 ? 0.0 : smoothstep(max(${HOME_FROM}, landing() - ${FLIGHT_HOME}), landing(), t);
			float hook = ${HOOK} * flow.w + 0.95 * home;
			vec3 p = launch.xyz * flow.w;
			p.xy = turn(p.xy, vec2(cos(hook), sin(hook)));
			return mix(p, artwork(goal.xyz, pose), home);
		}
		if (t >= ${C.point}) return vec3(0.0);
		float free = 1.0 - flow.x;
		float angle = field.w + orbit.y * flow.x + orbit.z * flow.y;
		float radius = mix(length(field.xy), orbit.x, flow.x) * flow.z;
		vec3 p = vec3(radius * vec2(cos(angle), sin(angle)), mix(orbit.w, field.z, free * free));
		if (free > 0.0) {
			// Cyclic shear has zero divergence. Varying depth gives parallax even in a void.
			p += ${CURL} * free * sin(field.yzx * vec3(0.31, 0.17, 0.24) + t * vec3(1.23, 0.86, -1.09));
		}
		p.yz = turn(p.yz, disc.xy);
		p.xy = turn(p.xy, disc.zw);
		float delay = ${FALL_SPREAD} * orbit.x / ${OUTER_RADIUS.toFixed(1)};
		return p * (1.0 - smoothstep(${FALL} + delay, ${FALL_END.toFixed(4)} + delay, t));
	}
`;

// CPU twin for checking continuity and projection without a WebGL context.
function ramp(t: number, a: number, b: number): number {
	const s = span(t, a, b);
	return s * s * (3 - 2 * s);
}

export function positionAt(data: BufferGeometry, i: number, t: number): Vector3 {
	const flow = flowAt(new Vector4(), t);
	if (t >= C.burst) {
		const launch = data.getAttribute("launch"), goal = data.getAttribute("goal");
		const lands = goal.getW(i) - LANDING_SPREAD * (data.getAttribute("ink").getW(i) % 1);
		const home = goal.getW(i) < 0 ? 0 : ramp(t, Math.max(HOME_FROM, lands - FLIGHT_HOME), lands);
		const hook = HOOK * flow.w + 0.95 * home;
		const p = new Vector3().fromBufferAttribute(launch, i).multiplyScalar(flow.w);
		p.set(p.x * Math.cos(hook) - p.y * Math.sin(hook), p.x * Math.sin(hook) + p.y * Math.cos(hook), p.z);
		const q = new Vector3().fromBufferAttribute(goal, i);
		const pose = logoTurn(new Vector4(), t);
		q.set(q.x, pose.x * q.y - pose.y * q.z, pose.y * q.y + pose.x * q.z);
		q.set(pose.w * q.z + pose.z * q.x, q.y, pose.z * q.z - pose.w * q.x);
		return home === 1 ? q : p.lerp(q, home);
	}
	if (t >= C.point) return new Vector3();
	const field = data.getAttribute("field"), orbit = data.getAttribute("orbit");
	const f = new Vector4().fromArray(field.array, 4 * i);
	const o = new Vector4().fromArray(orbit.array, 4 * i);
	const free = 1 - flow.x;
	const angle = f.w + o.y * flow.x + o.z * flow.y;
	const radius = mix(Math.hypot(f.x, f.y), o.x, flow.x) * flow.z;
	const p = new Vector3(
		radius * Math.cos(angle) + CURL * free * Math.sin(f.y * 0.31 + 1.23 * t),
		radius * Math.sin(angle) + CURL * free * Math.sin(f.z * 0.17 + 0.86 * t),
		mix(o.w, f.z, free * free) + CURL * free * Math.sin(f.x * 0.24 - 1.09 * t),
	);
	const d = discTurn(new Vector4(), t);
	p.set(p.x, d.x * p.y - d.y * p.z, d.y * p.y + d.x * p.z);
	p.set(d.z * p.x - d.w * p.y, d.w * p.x + d.z * p.y, p.z);
	const delay = FALL_SPREAD * o.x / OUTER_RADIUS;
	return p.multiplyScalar(1 - ramp(t, FALL + delay, FALL_END + delay));
}
