const DEFLECTION = 1.56;
const RING_WIDTH = 0.065;
const RING_GAIN = 3.4;
const WAVE_WIDTH = 0.6;
const WAVE_BEND = 0.24;
/** The glow around the light, from close to far: the finer grains melt into one gas. */
const GLOW = [0.5, 0.42, 0.34] as const;

export const screenVertex = /* glsl */`
	varying vec2 vUv;
	void main() {
		vUv = position.xy * 0.5 + 0.5;
		gl_Position = vec4(position.xy, 0.0, 1.0);
	}
`;

export const bloomFragment = /* glsl */`
	uniform sampler2D picture;
	uniform vec2 bloomStep;
	varying vec2 vUv;
	vec3 bright(vec2 uv) {
		vec3 c = texture2D(picture, uv).rgb;
		return min(c, vec3(3.6)) * smoothstep(0.05, 0.9, max(c.r, max(c.g, c.b)));
	}
	void main() {
		vec2 d = bloomStep * 0.25;
		gl_FragColor = vec4(0.25 * (bright(vUv + d) + bright(vUv - d)
			+ bright(vUv + vec2(d.x, -d.y)) + bright(vUv + vec2(-d.x, d.y))), 1.0);
	}
`;

// Trace the lens in the output pass. Distort the small bloom image with its source.
export const outputFragment = /* glsl */`
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform float finish, horizon, wave, refraction, pixelSize;
	uniform vec2 viewSize;
	#ifdef BLOOM
		uniform sampler2D bloomMap;
		uniform float bloomGain;
		uniform vec2 bloomStep;
		// Nine taps on a smaller copy: wide, and smooth enough to hide its pixels.
		vec3 soft(vec2 uv, vec2 d, float level) {
			vec3 sum = 4.0 * textureLod(bloomMap, uv, level).rgb;
			sum += 2.0 * (textureLod(bloomMap, uv + vec2(d.x, 0.0), level).rgb + textureLod(bloomMap, uv - vec2(d.x, 0.0), level).rgb
				+ textureLod(bloomMap, uv + vec2(0.0, d.y), level).rgb + textureLod(bloomMap, uv - vec2(0.0, d.y), level).rgb);
			sum += textureLod(bloomMap, uv + d, level).rgb + textureLod(bloomMap, uv - d, level).rgb
				+ textureLod(bloomMap, uv + vec2(d.x, -d.y), level).rgb + textureLod(bloomMap, uv + vec2(-d.x, d.y), level).rgb;
			return sum / 16.0;
		}
		// The wider glows, in rings: a square pattern would show around a single point.
		vec3 rings(vec2 uv, vec2 d, float level) {
			vec3 sum = textureLod(bloomMap, uv, level).rgb;
			float total = 1.0;
			for (int i = 0; i < 18; i++) {
				float ring = i < 6 ? 1.0 : 2.15;
				float angle = float(i) * (i < 6 ? 1.0472 : 0.5236);
				float weight = exp(-0.55 * ring * ring);
				sum += weight * textureLod(bloomMap, uv + ring * d * vec2(cos(angle), sin(angle)), level).rgb;
				total += weight;
			}
			return sum / total;
		}
	#endif

	vec3 arc(vec2 ray, float distanceFromRim, float width) {
		// A second, radially compressed image of the far side. Average
		// along the tangent so the bright knots draw out into short arcs.
		vec2 tangent = vec2(-ray.y, ray.x);
		float radius = horizon * (1.7 + 1.2 * distanceFromRim / width);
		vec2 uv = 0.5 - ray * radius / viewSize;
		vec2 d = tangent * radius * 0.071 / viewSize;
		vec3 source = 0.4 * texture2D(picture, uv).rgb
			+ 0.3 * (texture2D(picture, uv + d).rgb + texture2D(picture, uv - d).rgb);
		float boost = 1.0 + 0.69 * dot(ray, vec2(0.993, 0.122));
		return source * boost * ${RING_GAIN} * (1.0 - smoothstep(0.0, width, distanceFromRim));
	}

	void main() {
		if (finish == 0.0) {
			gl_FragColor = linearToOutputTexel(texture2D(picture, vUv));
			return;
		}
		vec2 uv = vUv;
		vec3 ring = vec3(0.0);
		float transmission = 1.0;
		if (horizon > 0.0 || refraction > 0.0) {
			vec2 p = (uv - 0.5) * viewSize;
			float r = max(length(p), 0.00001);
			vec2 ray = p / r;
			if (horizon > 0.0) {
				float rim = r - horizon;
				transmission = smoothstep(-0.63 * pixelSize, 0.63 * pixelSize, rim);
				float width = max(${RING_WIDTH} * horizon, 2.6 * pixelSize);
				if (abs(rim) < width) ring = arc(ray, abs(rim), width);
				uv -= ray * (${DEFLECTION} * horizon * horizon / max(r, horizon)) / viewSize;
			} else {
				// Opposite slopes compress the leading edge and hollow out its wake.
				float d = (r - wave) / ${WAVE_WIDTH};
				float shell = max(0.0, 1.0 - d * d);
				uv -= ray * (${WAVE_BEND} * refraction * shell * shell * (1.0 + d)) / viewSize;
			}
		}
		vec3 raw = texture2D(picture, uv).rgb;
		vec3 lit = raw;
		#ifdef BLOOM
			if (bloomGain > 0.0) {
				vec2 d = 1.1 * bloomStep;
				lit += bloomGain * (${GLOW[0]} * soft(uv, d, 0.0) + ${GLOW[1]} * rings(uv, bloomStep * 2.6, 1.0) + ${GLOW[2]} * rings(uv, bloomStep * 9.0, 3.0));
			}
		#endif
		if (horizon > 0.0) {
			// No light orbits this close: a dark gap, then the ring.
			lit *= smoothstep(1.02, 1.5, length((vUv - 0.5) * viewSize) / horizon);
			lit += ring;
		}
		// Compress all channels by the same factor to hold saturated reds.
		float top = max(0.0001, max(lit.r, max(lit.g, lit.b)));
		float excess = max(0.0, top - 0.42);
		float level = min(0.42, top) + excess / (1.0 + excess / 0.58);
		vec3 graded = mix(lit * (level / top), vec3(level), 0.9 * smoothstep(1.4, 11.0, top));
		gl_FragColor = linearToOutputTexel(vec4(mix(raw, graded * transmission, finish), 1.0));
	}
`;
