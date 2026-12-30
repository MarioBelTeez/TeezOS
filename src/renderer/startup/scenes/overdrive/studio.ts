import { Color, Mesh, ShaderMaterial, Vector2, Vector3, Vector4, type BufferGeometry, type Scene, type ShaderMaterialParameters } from "three";
import { makeField } from "./field.ts";

const TWILL_PITCH = 0.092;
/** Where a light panel starts to fade, as a share of its half size. */
const PANEL_CORE = 0.12;

export function uniforms() {
	return {
		now: { value: 0 }, phase: { value: 0 }, finish: { value: 0 }, fade: { value: 0 },
		backdrop: { value: new Color() }, resolution: { value: new Vector2() }, viewSize: { value: new Vector2() },
		field: { value: makeField() }, axle: { value: new Vector4() },
		shutter: { value: new Vector3() },
		drive: { value: new Vector4() }, shift: { value: new Vector4() }, lamps: { value: new Float32Array(5) }, signal: { value: 0 },
		macro: { value: -1 }, focus: { value: new Vector3() }, sweep: { value: 0 }, edge: { value: 0 },
		key: { value: new Vector3() }, fill: { value: new Vector3() }, rim: { value: new Vector3() },
	};
}
export type Uniforms = ReturnType<typeof uniforms>;

export function mesh(scene: Scene, geometry: BufferGeometry, u: Uniforms, vertexShader: string,
	fragmentShader: string, options: ShaderMaterialParameters = {}) {
	const material = new ShaderMaterial({ uniforms: u, vertexShader, fragmentShader, toneMapped: false, ...options });
	const object = new Mesh(geometry, material);
	object.frustumCulled = false;
	scene.add(object);
	return object;
}

export const studio = /* glsl */`
	uniform vec3 key, fill, rim;
	const vec3 red = vec3(1.0, 0.0021, 0.0072);
	const vec3 ice = vec3(0.77, 0.87, 1.0);
	float sq(float x) { return x * x; }
	float stripe(float d, float radius, float feather) {
		float w = max(feather, 0.72 * fwidth(d));
		return min(1.0, radius / w) * (1.0 - smoothstep(max(radius, w) - w, max(radius, w) + w, abs(d)));
	}
	float panel(vec3 p, vec3 r, vec3 c, vec3 u, vec3 v) {
		vec3 n = cross(u, v);
		float den = dot(n, r);
		float t = dot(c - p, n) / (den + (den >= 0.0 ? 0.0001 : -0.0001));
		vec3 h = p + t * r - c;
		vec2 uv = abs(vec2(dot(h, u) / dot(u, u), dot(h, v) / dot(v, v)));
		// Brightest in the middle, like cloth in front of a lamp: no edge ever shows on flat metal.
		vec2 lit = 1.0 - smoothstep(vec2(${PANEL_CORE}), vec2(1.5), uv);
		return step(0.0, t) * (lit.x * lit.y + 0.10 / (1.0 + 2.0 * dot(uv, uv)));
	}
	vec3 studio(vec3 p, vec3 r) {
		float a = panel(p, r, key, vec3(0.70, 0.16, 0.0), vec3(-1.6, 7.0, 0.0));
		float b = panel(p, r, fill, vec3(8.0, 0.0, 0.0), vec3(0.0, 0.0, 0.68));
		float c = panel(p, r, rim, vec3(0.0, 6.0, 0.0), vec3(0.0, 0.0, 0.50));
		return ice * (1.65 * a + 0.85 * b) + vec3(1.0, 0.07, 0.03) * c * 1.1
			+ ice * (0.012 + 0.08 * pow(max(0.0, r.y), 4.0));
	}
	float filteredWave(float phase) {
		return sin(phase) * (1.0 - smoothstep(1.5, 5.2, fwidth(phase)));
	}
	vec3 carbon(vec2 uv, vec3 n, vec3 v, vec3 coat) {
		vec2 st = mat2(0.8, 0.6, -0.6, 0.8) * uv / ${TWILL_PITCH};
		float resolve = 1.0 - smoothstep(0.12, 0.5, length(fwidth(st)));
		float warp = step(2.0, mod(floor(st.x) - floor(st.y), 4.0));
		vec2 yarn = mix(st, st.yx, warp);
		float arch = sin(3.14159 * fract(yarn.x));
		float fibre = filteredWave(yarn.x * 56.55);
		vec3 tangent = mix(vec3(0.8, -0.6, 0.0), vec3(0.6, 0.8, 0.0), warp);
		vec3 h = normalize(v + normalize(fill));
		float shine = pow(max(0.0, 1.0 - sq(dot(tangent, h))), 13.0);
		float weave = mix(0.52, (0.28 + 0.72 * arch) * (0.43 + 1.2 * shine + 0.16 * fibre), resolve);
		float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
		return ice * weave * 0.036 + coat * (0.058 + 0.46 * fresnel);
	}
`;
