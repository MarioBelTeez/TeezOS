// Both targets are ordinary RGBA8. Store display values throughout, including
// the room's dither, so dark themes and the final sRGB artwork survive the copy.
const palette = /* glsl */ `
	const vec3 pearl = vec3(246., 243., 241.) / 255.;
	const vec3 edge = vec3(218., 213., 216.) / 255.;
	const vec3 crimson = vec3(232., 0., 45.) / 255.;
	const vec3 garnet = vec3(122., 6., 19.) / 255.;
	const vec3 hot = vec3(255., 74., 92.) / 255.;
	const vec3 white = vec3(1., .993, .986);
	float bell(float v) { return exp2(-v * v); }
	float spot(vec2 p) { return exp2(-dot(p, p)); }
`;

export const screenVertex = /* glsl */ `
	varying vec2 vUv;
	void main() {
		vUv = position.xy * .5 + .5;
		gl_Position = vec4(position.xy, 0., 1.);
	}
`;

export const roomFragment = /* glsl */ `
	${palette}
	varying vec2 vUv;
	uniform vec2 extent, origin;
	uniform vec3 backdrop, spark;
	uniform float time, lightMix, dusk, wake, glass, charge, swell, shadow, floorY;

	float diffuseShadow(vec2 p) {
		p -= vec2(.36, -.54);
		vec2 q = abs(p);
		float hex = max(q.x, dot(q, vec2(.5, .866)));
		float gap = smoothstep(.2, 1.4, p.x) * smoothstep(.2, 1.8, p.y);
		float frame = bell((hex - 3.55) / 1.06) * (1. - gap);
		float stem = spot((p + vec2(.12, 1.2)) / vec2(1.04, 3.2));
		float bar = spot((p - vec2(0., 1.32)) / vec2(2.65, .92));
		return max(frame, max(stem, bar)) + .54 * spot((p - vec2(2.85, 2.86)) / 1.87);
	}

	void main() {
		if (lightMix == 0.) {
			gl_FragColor = vec4(backdrop, 0.);
			return;
		}
		vec2 p = (vUv - .5) * extent - origin;
		vec2 uv = (vUv - .5) * 2.;
		float radial = dot(uv, uv * vec2(.71, .88));
		float light = lightMix * (1. - .76 * dusk * smoothstep(.05, 1.32, radial));
		float floorDist = p.y - floorY;
		float drift = 1.2 * sin(time * .97);
		vec3 room = mix(pearl, edge, smoothstep(.02, 1.48, radial));
		room += .019 * bell((p.x + p.y * .52 + 6. - drift) * .21);
		room -= vec3(.043, .045, .025) * bell((floorDist - 1.65) * .48);
		room += .033 * bell((floorDist + 1.25) * .52);
		room -= vec3(.022, .021, .012) * bell((p.x - 9. + .24 * p.y + drift) * .23);
		float pool = spot(vec2(p.x * .24, floorDist * 1.39));
		room -= pool * (glass * vec3(.085, .145, .133) + shadow * vec3(.14, .15, .14));
		room += glass * vec3(.074, .035, .033) * spot(vec2(p.x * .35, (floorDist + .32) * 3.));
		if (shadow > 0.) room -= shadow * vec3(.087, .102, .098) * diffuseShadow(p);
		// The stage light goes down warm, not grey.
		room *= mix(vec3(1.), vec3(.86, .42, .47), dusk);
		vec3 col = mix(backdrop, room, light);

		// A small absorption halo keeps the distant point legible even on white.
		float d = length(p - spark.xy) / spark.z;
		col = mix(col, crimson, wake * (.1 * bell(d * .2) + .34 * bell(d * .55)));
		col = mix(col, crimson, wake * .85 * bell(d * .92));
		col = mix(col, white, wake * bell(1.7 * d));
		float r = length(p);
		col = mix(col, hot, charge * .3 * bell(r * .62));
		col = mix(col, white, charge * bell(r * 1.56) + swell * .21 * bell(r * .18));
		float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
		col += (noise - .5) * (light / 255.);
		gl_FragColor = vec4(col, wake * bell(d) + charge * bell(r * 1.56));
	}
`;

export const stripVertex = /* glsl */ `
	attribute vec3 tangent3;
	attribute vec4 halfWidth;
	uniform float floorY, turn, open, thinnest;
	uniform vec2 extent;
	varying vec4 band;
	varying vec3 across, along, eye;
	varying float depth, facingUp;
	varying vec2 share;
	void main() {
		vec3 p = position;
		vec3 w = halfWidth.xyz;
		vec3 d = tangent3;
		float fade = halfWidth.w;
		#ifdef MIRROR
			fade *= exp2(-max(0., p.y - floorY) * .42);
			p.y = 2. * floorY - p.y;
			w.y = -w.y;
			d.y = -d.y;
		#endif
		float a = turn * open;
		mat2 swivel = mat2(cos(a), -sin(a), sin(a), cos(a));
		p.xz = swivel * p.xz;
		w.xz = swivel * w.xz;
		d.xz = swivel * d.xz;
		vec4 centre = projectionMatrix * modelViewMatrix * vec4(p, 1.);
		vec4 ahead = projectionMatrix * modelViewMatrix * vec4(p + d * .02, 1.);
		vec4 side = projectionMatrix * modelViewMatrix * vec4(p + w, 1.);
		// On screen, in units of the logo's plane: never narrower than a line, so an edge-on band stays whole.
		vec2 run = (ahead.xy / ahead.w - centre.xy / centre.w) * extent;
		vec2 normal2 = normalize(vec2(-run.y, run.x) + 1e-7);
		vec2 half2 = (side.xy / side.w - centre.xy / centre.w) * extent * .5;
		float wide = dot(half2, normal2);
		float least = thinnest * smoothstep(0., .1, length(w));
		// Passing through edge-on it would turn over between two points and tear: keep one side up, and tell the light instead.
		facingUp = smoothstep(-least, least, wide) * 2. - 1.;
		half2 = wide < 0. ? -half2 : half2;
		half2 *= smoothstep(0., least * 2., abs(wide));
		half2 += normal2 * max(0., least - dot(half2, normal2));
		gl_Position = centre;
		gl_Position.xy += half2 * uv.y * 2. / extent * centre.w;
		// Divided again per pixel, so lines along the band stay straight where its width changes.
		float weight = length(w) + .002;
		share = vec2(uv.y * weight, weight);
		band = vec4(uv, fade, smoothstep(20., 36., position.z));
		across = normalize(w + vec3(1e-6));
		along = d;
		eye = cameraPosition - p;
		depth = position.z;
	}
`;

export const stripFragment = /* glsl */ `
	${palette}
	varying vec4 band;
	varying vec3 across, along, eye;
	varying float depth, facingUp;
	varying vec2 share;
	uniform float trace, divideAt, charge, open;
	void main() {
		float x = share.x / share.y;
		float rim = abs(x);
		float alpha = trace * band.z;
		#ifdef MIRROR
			float a = .3 * alpha * (1. - smoothstep(.2, 1., rim));
			gl_FragColor = vec4(crimson * a, 0.);
		#else
			#ifdef FRONT_ARC
				if (depth <= divideAt) discard;
			#else
				if (depth > divideAt) discard;
			#endif
			// A thin slab of glass, a little domed: the light goes a longer way through it when it is seen from the side.
			vec3 n = normalize(cross(along, across));
			vec3 v = normalize(eye);
			if (dot(n, v) < 0.) n = -n;
			n = normalize(n + across * x * facingUp * .42);
			float facing = clamp(dot(n, v), 0., 1.);
			float depthIn = 1. / max(.24, facing);
			float body = 1. - exp(-1.08 * depthIn);
			vec3 col = mix(crimson, garnet, smoothstep(.55, .04, facing) * .85);
			col = mix(col, hot, .3 * smoothstep(.6, 1., facing) * (1. - rim));

			// Its cut edges gather the light: a dark line, and a bright one just inside.
			float soft = max(fwidth(x), .012) + band.w * .3;
			float cut = smoothstep(.8 - soft, .97, rim);
			col = mix(col, garnet, .6 * cut);
			body = mix(body, .96, .7 * cut);
			float bevel = bell((rim - .8) / (.045 + soft)) * (1. - band.w);

			// Two soft white panels, high and to the side, gliding over it as it turns.
			vec3 r = reflect(-v, n);
			float panel = smoothstep(.3, .62, r.y) * (1. - smoothstep(.74, .97, r.y));
			panel += .7 * smoothstep(.42, .66, r.x) * (1. - smoothstep(.78, .95, r.x));
			float shine = min(1., panel * (.25 + .5 * (1. - facing)) + .45 * bevel) * (1. - .45 * band.w);

			// The energy running down its middle, white-hot at the head.
			float young = exp(-3.4 * band.x) * (1. - open) + .35 * charge + .5 * open + 1.6 * open * (1. - open);
			float core = bell(x / (.055 + soft * .5)) * (.3 + .7 * young) * (1. - .35 * band.w) + .16 * young * bell(x / .3);
			col = mix(col, white, clamp(shine + core, 0., 1.));

			float coverage = 1. - smoothstep(1. - min(.5, soft * 1.5), 1., rim);
			float a = alpha * coverage * clamp(max(body, shine + core), 0., 1.);
			gl_FragColor = vec4(col * a, a);
		#endif
	}
`;

export const logoVertex = /* glsl */ `
	attribute float piece;
	uniform vec4 pose[10];
	uniform float turn;
	varying vec3 artwork, faceNormal, eye, localPoint;
	varying float framePiece;
	void main() {
		vec4 move = pose[int(piece)];
		vec3 p = position * move.w + move.xyz;
		mat2 swivel = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
		p.xz = swivel * p.xz;
		vec3 n = normal;
		n.xz = swivel * n.xz;
		faceNormal = normalMatrix * n;
		vec4 view = modelViewMatrix * vec4(p, 1.);
		eye = -view.xyz;
		localPoint = position;
		framePiece = 1. - step(1.5, piece);
		#ifdef USE_COLOR
			artwork = color;
		#else
			artwork = vec3(0.);
		#endif
		gl_Position = projectionMatrix * view;
	}
`;

export const logoFragment = /* glsl */ `
	${palette}
	uniform float polish, sheen, sweep, reveal;
	varying vec3 artwork, faceNormal, eye, localPoint;
	varying float framePiece;
	void main() {
		// The left rail runs down from the crown, the shorter right rail rises.
		float along = localPoint.x > .6 && localPoint.y < 1.3
			? (localPoint.y + 4.2) / 5.3 : (4.9 - localPoint.y) / 9.2;
		if (framePiece > .5 && along > reveal) discard;
		#ifdef USE_COLOR
			vec3 base = sRGBTransferOETF(vec4(artwork, 1.)).rgb;
		#else
			vec3 base = vec3(13. / 255.);
		#endif
		vec3 n = normalize(faceNormal);
		vec3 r = reflect(-normalize(eye), n);
		float bevel = 1. - smoothstep(.68, 1., n.z);
		float panel = bell((r.x + .37 * r.y - .64 + .09 * sweep) * 5.6);
		float ceiling = bell((r.y - .67) * 6.2);
		float spec = (.036 + .34 * bevel) * (panel + .71 * ceiling);
		float diagonal = localPoint.x + .43 * localPoint.y + .58 * n.x + .37 * n.y;
		float line = bell((diagonal - sweep) * 3.35) + .17 * bell((diagonal - sweep) * .95);
		float tip = framePiece * bell((along - reveal) * 18.);
		vec3 lit = base * (1. - .19 * bevel) + vec3(.045, .005, .012) * bevel;
		// Broad reflections keep the colour under them; only the thin ones are white.
		lit = mix(lit, mix(white, min(base * 2.3 + .1, 1.), .7), min(.8, spec));
		lit = mix(lit, white, .42 * tip);
		#ifndef USE_COLOR
			// The sides are dark polished metal: the room runs along them.
			float side = 1. - smoothstep(.2, .8, n.z);
			float along2 = localPoint.y * .31 + localPoint.x * .17;
			lit = mix(lit, mix(garnet * .55, vec3(.62, .56, .6), .5 + .5 * sin(along2 * 2.1 + sweep * .35 + n.x * 1.4)), side * (.34 + .3 * max(0., n.y)));
		#endif
		vec3 col = mix(base, lit, polish);
		col = mix(col, white, sheen * line * (.34 + .37 * bevel));
		gl_FragColor = vec4(col, 0.);
	}
`;

// Alpha is a light mask in the scene target. The unlit room and logo contribute nothing.
export const bloomFragment = /* glsl */ `
	varying vec2 vUv;
	uniform sampler2D picture;
	uniform vec2 bloomStep;
	void main() {
		float energy = 0.;
		float cover = 0.;
		for (int y = -2; y <= 2; ++y) {
			for (int x = -2; x <= 2; ++x) {
				vec2 d = vec2(float(x), float(y));
				vec4 s = texture2D(picture, vUv + d * bloomStep * 1.3);
				float k = exp2(-.4 * dot(d, d));
				energy += s.a * s.g * s.g * k;
				cover += s.a * k;
			}
		}
		gl_FragColor = vec4(energy * .13, cover * .13, 0., 1.);
	}
`;

export const compositeFragment = /* glsl */ `
	${palette}
	varying vec2 vUv;
	uniform sampler2D picture;
	#ifdef BLOOM
		uniform sampler2D bloomMap;
		uniform vec2 bloomStep;
		uniform float bloomGain;
	#endif
	uniform vec2 extent, origin;
	uniform float glass, radius, refraction, ring, wave, floorY;
	void main() {
		vec2 p = (vUv - .5) * extent - origin;
		vec2 lookup = vUv;
		float r = length(p);
		if (wave > 0.) {
			// The same wavefront meets the floor, foreshortened in depth.
			float y = p.y - floorY;
			float ground = 1. - smoothstep(-.5, 1.15, y);
			vec2 floorRay = vec2(p.x, y * 4.2);
			float distance3 = sqrt(dot(floorRay, floorRay) + floorY * floorY);
			float d = (mix(r, distance3, ground) - ring) / (.32 + .018 * ring);
			vec2 slope = mix(p / max(r, .01), floorRay / distance3, ground);
			lookup += slope * (wave * d * bell(d) * 1.4 * smoothstep(1.5, 7., ring)) / extent;
		}
		float q = r / radius;
		float rim = 0.;
		vec2 split = vec2(0.);
		if (glass > 0. && q < 1.) {
			float z = sqrt(max(0., 1. - q * q));
			float lens = smoothstep(0., .62, z);
			rim = glass * bell((1. - q) * 17.) * smoothstep(0., .23, z);
			lookup -= p * (glass * refraction * (.3 + q * q) * lens) / extent;
			split = p * (.008 * rim) / extent;
		}
		vec3 col = texture2D(picture, lookup).rgb;
		if (glass > 0. && q < 1.) {
			col.r = texture2D(picture, lookup - split).r;
			col.b = texture2D(picture, lookup + split).b;
			vec2 normalXY = p / radius;
			float panel = spot((normalXY - vec2(-.42, .64)) / vec2(.38, .105));
			col = mix(col, vec3(.55, .48, .54), .24 * rim);
			col = mix(col, white, .38 * glass * panel + .56 * rim * max(0., normalXY.y - .4 * normalXY.x));
		}
		#ifdef BLOOM
			if (bloomGain > 0.) {
				// What the ribbon does to the room: a tinted shadow below it, and a little light around it.
				vec2 texel = bloomStep;
				float glow = 0.;
				float shade = 0.;
				for (int i = 0; i < 8; ++i) {
					float a = 6.2831853 * (float(i) + .5) / 8.;
					vec2 ring8 = vec2(cos(a), sin(a)) * texel;
					glow += texture2D(bloomMap, vUv + ring8 * 2.2).r;
					shade += texture2D(bloomMap, vUv + ring8 * 3.6 + vec2(-.012, .034)).g;
				}
				float self = texture2D(picture, lookup).a;
				col *= 1. - bloomGain * (.125 * shade) * (1. - self) * vec3(.05, .34, .27);
				col += vec3(1., .55, .52) * (bloomGain * .02 * glow);
			}
		#endif
		gl_FragColor = vec4(col, 1.);
	}
`;

export const moteVertex = /* glsl */ `
	attribute vec4 seed;
	uniform float time, releaseAt;
	varying float intensity;
	varying vec2 disc;
	void main() {
		float age = max(0., time - releaseAt - .16 * seed.w);
		vec3 p = position * (1. - exp(-3.95 * age));
		p.y += age * (.56 + seed.x);
		vec4 view = modelViewMatrix * vec4(p, 1.);
		view.xy += uv * (.05 + .13 * seed.z * seed.z);
		gl_Position = projectionMatrix * view;
		disc = uv;
		intensity = smoothstep(.08, .26, age) * (1. - smoothstep(.42, .74 + .39 * seed.y, age));
	}
`;

export const moteFragment = /* glsl */ `
	varying float intensity;
	varying vec2 disc;
	void main() {
		float d = dot(disc, disc);
		float a = intensity * exp2(-5. * d) * (1. - d * .5);
		a *= .62;
		gl_FragColor = vec4(vec3(.97, .36, .43) * a, a);
	}
`;
