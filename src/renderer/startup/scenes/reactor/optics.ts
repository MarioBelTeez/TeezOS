// One plane just above the jaws. Positions in its own frame keep the
// graduations registered through the last common turn.
export const instrumentVertex = /* glsl */`
	varying vec2 p;
	varying vec3 eye;
	varying float height;
	void main() {
		p = position.xy;
		height = modelMatrix[3].z;
		eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
		gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	}
`;

export const instrumentFragment = /* glsl */`
	varying vec2 p;
	varying vec3 eye;
	varying float height;
	uniform float pilot, shaft, marks, scan, stroke, arms[6];
	const float TAU = 6.28318530718;

	float band(float d, float width, float aa) {
		return 1.0 - smoothstep(width - aa, width + aa, abs(d));
	}

	void main() {
		float r = length(p);
		float aa = max(0.002, 0.55 * fwidth(r));
		float w = max(stroke, 1.45 * aa);
		vec3 light = vec3(0.0);
		// Keep the source on the optical axis while the markings stand proud.
		vec2 ray = (p - eye.xy) / eye.z;
		// Where the eye's ray meets the bottom of the bore: the source stands there.
		vec2 base = p + (height + 11.4) * ray;
		if (shaft > 0.0) {
			// Light standing in the six-sided bore: densest at the source, gone before the edge.
			vec2 q = abs(base);
			float hex = max(q.x, dot(q, vec2(0.5, 0.866)));
			float density = 0.3 * exp(-0.5 * hex) * (1.0 - smoothstep(4.0, 8.0, hex));
			float dither = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))) - 0.5;
			light += vec3(1.0, 0.009, 0.036) * shaft * max(0.0, density + dither * 0.004);
		}
		if (pilot > 0.0) {
			float lens = 0.2 + 0.34 * pilot;
			float far = length(base) / lens;
			light += pilot * (vec3(5.4, 2.6, 2.6) * exp(-1.6 * far * far) + vec3(0.9, 0.012, 0.035) * exp(-0.75 * far));
		}
		if (marks > 0.0 && r > 5.35) {
			float a = atan(p.y, p.x);
			float index = floor(a * 120.0 / TAU + 0.5);
			float distanceToTick = (a - index * TAU / 120.0) * r;
			float major = 1.0 - step(0.5, mod(index, 5.0));
			float len = 0.104 + major * 0.135;
			float tick = band(distanceToTick, w, aa) * band(r - 6.02 - len * 0.5, len * 0.5, aa);
			float scale = max(0.51 * band(r - 6.02, w, aa), tick * (0.65 + 0.35 * major));

			float trail = mod(scan - a, TAU * 0.5);
			float arc = band(r - 5.77, w * 1.43, aa) * (1.0 - smoothstep(0.02, 0.71, trail));
			float jaw = floor(a * 6.0 / TAU + 0.5);
			float tangent = r * (a - jaw * TAU / 6.0);
			float gap = arms[int(mod(jaw, 6.0))] * 0.21;
			float mark = band(abs(tangent) - gap - 0.11, 0.11, aa) * band(r - 6.47, 1.6 * w, aa);
			light += marks * (vec3(0.205, 0.016, 0.031) * scale + vec3(0.54, 0.073, 0.122) * arc
				+ vec3(0.46, 0.113, 0.166) * mark);
		}
		gl_FragColor = vec4(light, 1.0);
	}
`;

export const screenVertex = /* glsl */`
	varying vec2 vUv;
	void main() {
		vUv = 0.5 + 0.5 * position.xy;
		gl_Position = vec4(position.xy, 0.0, 1.0);
	}
`;

export const bloomFragment = /* glsl */`
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform vec2 bloomStep;
	void main() {
		vec3 light = vec3(0.0);
		for (int j = -1; j <= 1; j++) {
			for (int i = -1; i <= 1; i++) {
				vec3 c = texture2D(picture, vUv + vec2(i, j) * bloomStep / 3.0).rgb;
				light += min(c, vec3(3.0)) * smoothstep(0.57, 1.4, max(c.r, max(c.g, c.b)));
			}
		}
		gl_FragColor = vec4(light / 9.0, 1.0);
	}
`;

export const outputFragment = /* glsl */`
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform float finish;
	#ifdef BLOOM
		uniform sampler2D bloomMap;
		uniform vec2 bloomStep;
		uniform float bloomGain;
	#endif
	void main() {
		vec3 raw = texture2D(picture, vUv).rgb;
		vec3 lit = raw;
		#ifdef BLOOM
			if (bloomGain > 0.0) {
				vec2 d = bloomStep * 0.91;
				vec3 blur = texture2D(bloomMap, vUv + d).rgb + texture2D(bloomMap, vUv - d).rgb
					+ texture2D(bloomMap, vUv + vec2(d.x, -d.y)).rgb + texture2D(bloomMap, vUv + vec2(-d.x, d.y)).rgb;
				lit += bloomGain * (0.17 * blur + 0.32 * texture2D(bloomMap, vUv).rgb);
			}
		#endif
		// Soft shoulder only above diffuse grey. Keep the toe and crimson blacks.
		// By the brightest channel, so crimson stays crimson; only what is far too bright goes white.
		float top = max(max(lit.r, max(lit.g, lit.b)), 1e-4);
		float excess = max(top - 0.42, 0.0);
		float level = min(top, 0.42) + excess / (1.0 + excess / 0.58);
		vec3 graded = mix(lit * level / top, vec3(level), 0.55 * smoothstep(1.2, 6.0, top));
		gl_FragColor = linearToOutputTexel(vec4(mix(raw, graded, finish), 1.0));
	}
`;
