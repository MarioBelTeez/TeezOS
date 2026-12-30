const CURVATURE = 0.061;
const FRINGE = 0.0024;
const SCAN_DEPTH = 0.041;
const PHOSPHOR = 1.48;
const BLOOM_GAIN = 0.52;

export const screenVertex = /* glsl */`
	varying vec2 vUv;
	void main() {
		vUv = position.xy * 0.5 + 0.5;
		gl_Position = vec4(position.xy, 0.0, 1.0);
	}
`;

export const copyFragment = /* glsl */`
	uniform sampler2D field;
	varying vec2 vUv;
	void main() {
		gl_FragColor = texture2D(field, vUv);
	}
`;

export const bloomFragment = /* glsl */`
	uniform sampler2D picture;
	uniform vec2 bloomStep;
	varying vec2 vUv;
	vec3 bright(vec2 uv) {
		vec3 c = texture2D(picture, uv).rgb;
		return min(c, vec3(2.8)) * smoothstep(0.21, 0.95, max(c.r, max(c.g, c.b)));
	}
	void main() {
		vec2 d = bloomStep * 0.25;
		vec2 e = vec2(d.x, -d.y);
		gl_FragColor = vec4(0.25 * (bright(vUv+d) + bright(vUv-d) + bright(vUv+e) + bright(vUv-e)), 1.0);
	}
`;

export const outputFragment = /* glsl */`
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform float finish, now, tube, aperture, wash, ignition, extendLine;
	uniform vec2 resolution;
	#ifdef BLOOM
		uniform sampler2D bloomMap;
		uniform vec2 bloomStep;
		uniform float bloom;
		vec3 glow(vec2 uv, float lod) {
			vec2 d = bloomStep * exp2(lod) * 0.82;
			vec2 e = vec2(d.x, -d.y);
			return 0.25 * (textureLod(bloomMap, uv+d, lod).rgb + textureLod(bloomMap, uv-d, lod).rgb
				+ textureLod(bloomMap, uv+e, lod).rgb + textureLod(bloomMap, uv-e, lod).rgb);
		}
	#endif

	const vec3 warm = vec3(1.0, 0.897, 0.73);
	vec3 filament(vec2 q) {
		float tip = max(abs(q.x) - extendLine * 0.53, 0.0);
		float r = length(vec2(tip, q.y) * resolution);
		float width = max(1.12, resolution.y * 0.0013);
		float u = r / width;
		float line = exp(-0.94*u*u) + 0.14 * exp(-0.31*u) + 0.019 * exp(-0.057*u);
		float centre = length(q * resolution) / width;
		float spark = (1.0 - extendLine) * (2.3 * exp(-0.11*centre*centre) + 0.39 * exp(-0.079*centre));
		return warm * ignition * ${PHOSPHOR} * (spark + line * (1.0 - 0.86 * q.x*q.x));
	}

	void main() {
		if (finish == 0.0) {
			gl_FragColor = linearToOutputTexel(texture2D(picture, vUv));
			return;
		}
		vec2 q = vUv - 0.5;
		vec2 uv = vUv;
		float corners = 1.0, mask = 1.0, radius = dot(q,q);
		if (tube > 0.0) {
			vec2 curved = q * (1.0 + tube * ${CURVATURE} * radius);
			uv = 0.5 + vec2(curved.x, curved.y / max(aperture, 0.0001));
			vec2 edge = max(abs(uv - 0.5) - 0.426, 0.0);
			float border = length(edge) - 0.074;
			float feather = max(0.004, 1.45 / (resolution.y * max(0.002, aperture)));
			mask = mix(1.0, 1.0 - smoothstep(-feather, feather, border), tube);
			corners = 1.0 - tube * 0.69 * smoothstep(0.14, 0.53, radius);
		}
		vec3 raw = vec3(0.0), lit = vec3(0.0);
		if (aperture > 0.0 && mask > 0.0) {
			raw = texture2D(picture, uv).rgb;
			lit = raw;
			if (tube > 0.0) {
				vec2 fringe = q * radius * 4.0 * ${FRINGE} * tube;
				lit.r = texture2D(picture, uv + fringe).r;
				lit.b = texture2D(picture, uv - fringe).b;
				float luma = dot(lit, vec3(0.24, 0.66, 0.10));
				lit = mix(lit, warm * (1.5 * luma + 0.024), wash);
				float scan = cos(6.2831853 * gl_FragCoord.y / max(3.0, resolution.y / 304.0));
				float roll = sin(6.2831853 * (vUv.y * 1.25 - now * 0.74));
				lit *= corners * (1.0 + tube * (${SCAN_DEPTH} * scan + 0.045 * roll));
			}
			#ifdef BLOOM
				if (bloom > 0.0) {
					lit += bloom * ${BLOOM_GAIN} * (0.55 * glow(uv, 0.0) + 0.36 * glow(uv, 1.65) + 0.23 * glow(uv, 3.45));
				}
			#endif
			lit *= mask;
		}
		if (ignition > 0.0) lit += filament(q);
		float peak = max(0.0001, max(lit.r, max(lit.g, lit.b)));
		float high = max(0.0, peak - 0.62);
		float compressed = min(0.62, peak) + high / (1.0 + high / 0.38);
		vec3 graded = lit * (compressed / peak);
		vec4 shown = linearToOutputTexel(vec4(mix(raw, graded, finish), 1.0));
		// Half a step of grain keeps the long dark gradients from banding.
		float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
		gl_FragColor = vec4(shown.rgb + (grain - 0.5) / 255.0 * finish, 1.0);
	}
`;
