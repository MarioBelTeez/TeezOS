import { LOGO_PIECES } from "../../logo.ts";
import { companions } from "./geometry.ts";
import { FLOOR } from "./motion.ts";

const COUNT = LOGO_PIECES + companions.length;
const BEND = 0.085;
const DISPERSION = 0.42;
const FROST = 3.4;
const RIM = 0.5;
const INSIDE = 0.8;
const PANELS = 1.0;
const GLINT = 1.6;

export const glassVertex = /* glsl */`
	attribute float piece;
	attribute vec4 cut;
	attribute vec3 paint;
	uniform mat4 pose[${COUNT}];
	// roughness, visibility, sustained light, attack
	uniform vec4 state[${COUNT}];
	uniform float polish, joined;
	varying vec3 eye, surface, ink, local;
	varying vec4 response;
	varying float bevel, height, id;
	void main() {
		int i = int(piece);
		mat4 m = pose[i];
		response = state[i];
		id = piece;
		local = position;
		ink = paint;
		float pixel = step(2.5, piece) * (1.0 - step(9.5, piece));
		float relief = (1.0 - polish) * (1.0 - 0.82 * joined * pixel);
		bevel = cut.w * relief;
		vec4 p = m * vec4(position + cut.xyz * relief, 1.0);
		height = p.y - (${FLOOR.toFixed(1)});
		vec3 n = normalize(mat3(m) * normal);
		#ifdef MIRROR
			p.y -= height * 2.0;
			n.y = -n.y;
		#endif
		vec4 v = viewMatrix * p;
		eye = -v.xyz;
		surface = mat3(viewMatrix) * n;
		gl_Position = projectionMatrix * v;
	}
`;

export const glassFragment = /* glsl */`
	varying vec3 eye, surface, ink, local;
	varying vec4 response;
	varying float bevel, height, id;
	uniform float now, joined, polish, sweep, finish, chord, pass;
	uniform vec2 resolution;
	uniform sampler2D field, rear;

	// One soft light panel in the room, met by the reflected ray. Because it hangs
	// at a real distance its image slides and bends over a flat face.
	float panel(vec3 p, vec3 r, vec3 centre, vec3 across, vec3 up, vec2 size, float soft) {
		vec3 facing = cross(across, up);
		float along = dot(centre - p, facing) / dot(r, facing);
		vec3 q = p + r * along - centre;
		vec2 a = abs(vec2(dot(q, across), dot(q, up))) / size;
		vec2 lit = 1.0 - smoothstep(vec2(1.0 - soft), vec2(1.0), a);
		return along > 0.0 ? lit.x * lit.y : 0.0;
	}

	vec3 studio(vec3 p, vec3 r) {
		const vec3 X = vec3(1.0, 0.0, 0.0), Y = vec3(0.0, 1.0, 0.0), Z = vec3(0.0, 0.0, 1.0);
		float top = panel(p, r, vec3(-5.0, 19.0, -30.0), X, Z, vec2(17.0, 13.0), 0.7);
		float key = panel(p, r, vec3(-19.0, 8.0, 4.0), X, Y, vec2(7.0, 21.0), 0.75);
		float slit = panel(p, r, vec3(-7.5, 8.0, 4.0), X, Y, vec2(1.5, 21.0), 0.8);
		float cool = panel(p, r, vec3(31.0, 2.0, -30.0), Z, Y, vec2(15.0, 17.0), 0.85);
		float pink = panel(p, r, vec3(-31.0, -3.0, -38.0), Z, Y, vec2(13.0, 13.0), 0.85);
		float horizon = exp(-abs(r.y + 0.1) * 5.0);
		return vec3(0.010, 0.014, 0.05) + vec3(0.035, 0.06, 0.15) * horizon + ${PANELS.toFixed(2)} * (
			vec3(0.92, 0.96, 1.0) * top + vec3(0.62, 0.72, 1.0) * (key * 0.8 + slit)
			+ vec3(0.05, 0.62, 0.95) * cool + vec3(0.72, 0.16, 0.66) * pink);
	}

	// Each channel integrates to one, including between mip levels.
	vec3 spectrum(vec2 uv, vec2 d, float lod) {
		return textureLod(field, uv - d, lod).rgb * vec3(0.55, 0.0, 0.0)
			+ textureLod(field, uv - 0.6*d, lod).rgb * vec3(0.35, 0.13, 0.0)
			+ textureLod(field, uv - 0.2*d, lod).rgb * vec3(0.10, 0.42, 0.02)
			+ textureLod(field, uv + 0.2*d, lod).rgb * vec3(0.0, 0.36, 0.18)
			+ textureLod(field, uv + 0.6*d, lod).rgb * vec3(0.0, 0.09, 0.36)
			+ textureLod(field, uv + d, lod).rgb * vec3(0.0, 0.0, 0.44);
	}

	vec3 spectrum2(vec2 uv, vec2 d, float lod) {
		return vec3(textureLod(rear, uv - d, lod).r, textureLod(rear, uv, lod).g, textureLod(rear, uv + d, lod).b);
	}

	void main() {
		bool facet = ink.r >= 0.0;
		vec3 art = facet ? ink : vec3(0.004024717);
		#if !defined(MIRROR) && !defined(REAR)
			if (finish == 0.0) {
				gl_FragColor = vec4(art, 1.0);
				return;
			}
		#endif
		vec3 n = normalize(surface), v = normalize(eye);
		float cosine = abs(dot(n, v));
		float edge = 1.0 - cosine;
		float grazing = edge * edge * edge;
		float smoke = 1.0 - step(0.0, response.x);
		float rough = mix(response.x, 0.84, smoke) * (1.0 - joined * (1.0 - step(9.5, id)));
		float wake = response.z, hit = response.w;
		float depth = eye.z;
		float haze = exp(-0.041 * max(0.0, depth - 32.0));
		float nearFade = smoothstep(6.0, 19.0, depth);
		float near = 0.13 + 0.87 * nearFade;
		float phase = 9.0 * cosine + 0.34 * local.y - 0.22 * local.x + id * 1.67 + now * 0.5;
		vec3 film = 0.62 + 0.38 * cos(phase + vec3(0.0, 2.15, 4.19));
		vec3 iris = mix(vec3(0.3, 0.55, 1.0), film, 0.6);
		vec3 r = reflect(-v, n);
		float facets = facet ? smoothstep(0.04, 0.43, length(n.xy)) : 0.0;
		float fresnel = 0.07 + 0.93 * pow(edge, 3.6);
		vec3 env = studio(-eye, r);
		#ifdef REAR
			// The far walls, seen from inside: what they mirror gives the body its depth.
			vec3 inner = env * mix(vec3(0.62, 0.74, 1.0), film, 0.45) * (0.16 + 0.5 * grazing + 0.5 * bevel);
			inner += iris * (0.012 + 0.06 * wake + 0.12 * hit + bevel * (0.10 + 0.22 * wake + 0.6 * hit));
			gl_FragColor = vec4(inner * near * (1.0 - 0.7 * smoke) * haze * response.y * ${INSIDE}, 1.0);
			return;
		#else
			float gloss = mix(1.0, 0.45, rough);
			vec3 mirror = env * mix(vec3(1.0), film, 0.25 + 0.45 * bevel) * (fresnel + 0.42 * bevel + 0.10 * facets) * gloss;
			vec3 rim = iris * bevel * (0.10 + 0.34 * wake + 1.5 * hit) * ${RIM};
			// Frosted glass holds a little light in its skin, brighter towards its edges.
			vec3 skin = mix(vec3(0.10, 0.19, 0.42), vec3(0.24, 0.13, 0.44), 0.5 + 0.5 * n.x)
				* rough * (0.05 + 0.13 * max(0.0, 0.55 + 0.6 * n.y) + 0.12 * edge);
			// The artwork's own facets catch the note, each by its direction, so a tuned piece never goes flat.
			float turned = facet ? 0.5 + 0.5 * dot(n, vec3(-0.62, 0.72, 0.3)) : 0.5;
			vec3 woken = iris * (0.045 * wake + 0.3 * hit) * (0.2 + 0.8 * edge + 1.3 * turned * turned * turned);
			vec3 light = (mirror + rim + skin * (1.0 - 0.5 * smoke) + woken) * near;
			#ifdef MIRROR
				vec3 seen = light + (facet ? art * joined * 0.8 : vec3(0.0));
				gl_FragColor = vec4(seen * haze * response.y, clamp(height / 16.0, 0.0, 1.0));
			#else
				vec2 uv = gl_FragCoord.xy / resolution;
				vec2 aspect = vec2(resolution.y / resolution.x, 1.0);
				vec2 bend = n.xy * aspect * ${BEND} * (0.55 + 0.9 * edge);
				float lod = max(0.0, rough * ${FROST} + log2(resolution.y / 1080.0) + 1.7 * (1.0 - nearFade));
				vec3 through = spectrum(uv - bend, bend * ${DISPERSION} * (0.3 + edge + bevel), lod);
				vec3 inside = textureLod(rear, uv - bend * 0.25, 0.5 * lod).rgb
					+ 0.35 * spectrum2(uv - bend * 1.1, bend * 0.5, lod);
				vec3 absorption = mix(vec3(0.62, 0.78, 0.95), vec3(0.16, 0.09, 0.32), smoke);
				vec3 body = (through * absorption + inside * (1.0 - 0.6 * smoke)) * (1.0 - fresnel);
				// Joined, the artwork's colours are the colour of the glass itself, lit from within.
				if (facet) {
					float well = 0.62 + 0.38 * smoothstep(-4.6, 3.6, local.y + 0.35 * local.x);
					// Light goes in at the top and gathers at the edges; the room still shines through.
					vec3 dyed = art * (0.82 * well + 0.4 * turned * turned) * mix(vec3(1.0), film * 1.35, 0.16 + 0.3 * facets)
						+ (through * 1.4 + inside) * (0.10 + 1.25 * art);
					body = mix(body, dyed, joined);
					// The room's long lamp passes over the finished block, broken by every facet.
					float lamp = local.x * 0.86 + local.y * 0.5 - pass + n.x * 2.6 - n.y * 1.7;
					vec3 split = lamp + vec3(-0.16, 0.0, 0.18);
					light += joined * (0.62 * exp(-split * split * 1.5) + 0.3 * exp(-(split - 2.3) * (split - 2.3) * 14.0)) * (0.35 + 0.65 * art + 0.2 * facets);
				}
				float band = local.x + 0.52 * local.y - sweep;
				float glint = exp(-3.0 * band * band) * joined * (0.05 + 0.8 * bevel + 0.22 * facets + 0.33 * grazing);
				light += ${GLINT} * glint * (0.58 + 0.42 * cos(4.4 * band + vec3(0.0, 2.1, 4.2)));
				vec3 clear = texture2D(field, uv).rgb;
				vec3 glass = mix(clear, light + body, haze * response.y);
				// The trailing edge of the travelling reflection deposits the ink.
				float paper = smoothstep(-0.22, 1.48, -band) * joined;
				float dry = max(polish, paper * 0.94);
				gl_FragColor = vec4(mix(glass, art, dry * (1.0 - step(9.5, id))), 1.0);
			#endif
		#endif
	}
`;
