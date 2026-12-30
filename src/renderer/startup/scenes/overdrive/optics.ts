import { CUES as C } from "./cues.ts";
import { fieldGLSL } from "./field.ts";

export const BLOOM_SCALE = 4;
const BLOOM_GAIN = 0.46;
const VIGNETTE = 0.46;
const DEFOCUS = 0.013;
const RADIAL_BLUR = 0.062;
const TICKS = 53;
const EDGE_WIDTH = 0.026;

export const screenVertex = /* glsl */`
	varying vec2 vUv;
	void main() {
		vUv = 0.5 * position.xy + 0.5;
		gl_Position = vec4(position.xy, 0.0, 1.0);
	}
`;

export const bloomFragment = /* glsl */`
	uniform sampler2D picture;
	uniform vec2 bloomStep;
	varying vec2 vUv;
	vec3 bright(vec2 uv) {
		vec3 c = min(texture2D(picture, uv).rgb, vec3(4.0));
		return c * smoothstep(0.13, 0.89, max(c.r, max(c.g, c.b)));
	}
	void main() {
		vec2 d = bloomStep * 0.25;
		gl_FragColor = vec4(0.25 * (bright(vUv + d) + bright(vUv - d)
			+ bright(vUv + vec2(d.x, -d.y)) + bright(vUv + vec2(-d.x, d.y))), 1.0);
	}
`;

export const outputFragment = /* glsl */`
	${fieldGLSL}
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform float now, finish, edge, macro;
	uniform vec2 resolution, viewSize;
	uniform vec3 focus, backdrop;
	uniform vec4 drive, shift, axle;
	uniform vec3 shutter;
	#ifdef BLOOM
		uniform sampler2D bloomMap;
		uniform vec2 bloomStep;
		vec3 glow(vec2 uv, float lod, float radius) {
			vec2 d = bloomStep * radius;
			return 0.25 * (textureLod(bloomMap, uv + d, lod).rgb + textureLod(bloomMap, uv - d, lod).rgb
				+ textureLod(bloomMap, uv + vec2(-d.x, d.y), lod).rgb + textureLod(bloomMap, uv + vec2(d.x, -d.y), lod).rgb);
		}
	#endif

	vec3 closeup(vec2 uv, vec4 src) {
		vec2 aspect = vec2(resolution.y / resolution.x, 1.0);
		float blur = smoothstep(0.042, 0.38, abs(src.a - focus.x) + abs(uv.y - 0.53) * 0.22);
		float radius = ${DEFOCUS} * blur;
		vec2 hub = vec2(0.5) + vec2(-0.16, -0.055) * aspect;
		vec2 radial = (uv - hub) / aspect;
		vec2 tangent = vec2(-radial.y, radial.x) * focus.y * (1.0 - smoothstep(0.33, 0.51, length(radial)));
		vec3 c = src.rgb;
		for (int i = 0; i < 8; i++) {
			float a = float(i) * 2.39996;
			vec2 offset = radius * sqrt((float(i) + 0.5) / 8.0) * vec2(cos(a), sin(a)) + tangent * ((float(i) - 3.5) / 8.0);
			c += texture2D(picture, uv + offset * aspect).rgb;
		}
		return c / 9.0;
	}

	vec3 tach(vec2 uv) {
		vec2 p = (uv - vec2(0.5, -0.91)) * vec2(resolution.x / resolution.y, 1.0);
		float arc = min(0.386, 0.42 * resolution.x / resolution.y);
		float a = (atan(p.x, p.y) / arc * 0.5 + 0.5) * ${TICKS.toFixed(1)};
		float k = floor(a);
		float revs = smoothstep(${C.grid}, ${C.lights[4] + 0.19}, now);
		float pixel = 1.0 / resolution.y;
		float width = max(0.00089, 0.8 * pixel);
		float d = abs(fract(a) - 0.5) * 2.0 * arc / ${TICKS.toFixed(1)};
		float tick = 1.0 - smoothstep(width - 0.64 * pixel, width + 0.64 * pixel, d);
		float h = mod(k, 5.0) < 0.5 ? 0.016 : 0.009;
		tick *= 1.0 - smoothstep(h - pixel, h + pixel, abs(length(p) - 1.043));
		tick *= step(0.0, a) * (1.0 - step(${TICKS.toFixed(1)}, a));
		vec3 color = mix(vec3(0.92, 0.28, 0.018), vec3(1.0, 0.005, 0.003), step(0.77, a / ${TICKS.toFixed(1)}));
		return tick * mix(vec3(0.034), color, step(k + 0.5, revs * ${TICKS.toFixed(1)}));
	}

	void main() {
		vec2 uv = vUv;
		if (finish == 0.0 || now < ${C.ignition}) {
			gl_FragColor = linearToOutputTexel(vec4(texture2D(picture, uv).rgb, 1.0));
			return;
		}
		if (macro > 2.5) {
			float shim = sin(uv.y * 77.0 - now * 51.0 + 1.8 * sin(uv.x * 43.0)) + sin(uv.y * 121.0 - now * 70.0 + uv.x * 23.0);
			uv.x += 0.0017 * shim * focus.z * smoothstep(0.35, 0.91, uv.y);
		}
		vec4 source = texture2D(picture, uv);
		vec3 c = source.rgb;
		if (now < ${C.grid}) {
			c = closeup(uv, source);
		} else if (now < ${C.launch}) {
			c += tach(uv);
		} else if (now < ${C.track}) {
			vec2 velocity = (uv - vec2(0.5, 0.48)) * (${RADIAL_BLUR} * drive.y / 150.0) * (1.0 + shift.w * 0.53);
			c = 0.24 * c + 0.22 * (texture2D(picture, uv - 0.23 * velocity).rgb + texture2D(picture, uv + 0.23 * velocity).rgb)
				+ 0.16 * (texture2D(picture, uv - 0.51 * velocity).rgb + texture2D(picture, uv + 0.51 * velocity).rgb);
		} else if (now < ${C.silence}) {
			vec2 p = (uv - 0.5) * viewSize;
			vec2 car = axle.xy + vec2(cos(axle.z), sin(axle.z)) - cameraPosition.xy;
			float outer = smoothstep(0.14, 0.53, length(uv - 0.5)) * smoothstep(1.98, 3.1, length(p - car));
			vec2 d = outer * (shutter.xy + p * shutter.z) / viewSize;
			c = 0.2 * (c + texture2D(picture, uv + d * 0.25).rgb + texture2D(picture, uv - d * 0.25).rgb
				+ texture2D(picture, uv + d * 0.5).rgb + texture2D(picture, uv - d * 0.5).rgb);
		}
		#ifdef BLOOM
			float bloom = ${BLOOM_GAIN} * (1.0 - smoothstep(${C.click - 0.35}, ${C.click.toFixed(2)}, now));
			if (bloom > 0.0) c += bloom * (0.54 * glow(uv, 0.0, 0.66) + 0.34 * glow(uv, 1.7, 2.3) + 0.27 * glow(uv, 3.5, 7.8));
		#endif
		if (now >= ${C.silence} && now < ${C.impact}) {
			float d = sampleField((uv - 0.5) * viewSize).x;
			float px = viewSize.y / resolution.y;
			float w = max(${EDGE_WIDTH}, 1.55 * px);
			c += vec3(1.0, 0.004, 0.009) * edge * 0.43 * smoothstep(0.0, px, d) * (1.0 - smoothstep(w, w + px, d));
		}
		vec2 centre = uv - 0.5;
		if (now >= ${C.impact}) {
			// The blow leaves a red haze hanging behind the metal.
			float age = now - ${C.impact};
			vec2 h = (uv - vec2(0.5, 0.44)) * vec2(resolution.x / resolution.y, 1.0);
			c += vec3(1.0, 0.03, 0.03) * (0.10 * exp(-3.4 * age) + 0.022) * exp(-6.0 * dot(h, h)) * (1.0 - smoothstep(${C.click - 0.46}, ${C.click.toFixed(2)}, now));
		}
		float shade = 1.0 - ${VIGNETTE} * smoothstep(0.06, 0.59, dot(centre, centre));
		// The theme is already display-referred. Keep it out of the shoulder.
		vec3 light = max(vec3(0.0), c - backdrop);
		float peak = max(light.r, max(light.g, light.b));
		float excess = max(0.0, peak - 0.42);
		float level = min(peak, 0.42) + excess / (1.0 + excess / 0.58);
		vec3 graded = min(c, backdrop) + shade * light * level / max(0.00001, peak);
		vec4 shown = linearToOutputTexel(vec4(mix(c, graded, finish), 1.0));
		// Half a step of grain keeps the long dark gradients from banding.
		float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
		gl_FragColor = vec4(shown.rgb + (grain - 0.5) / 255.0 * finish, 1.0);
	}
`;
