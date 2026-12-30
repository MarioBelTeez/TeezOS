/**
 * The painted backgrounds, the heart that opens them, and the candy the logo
 * is made of. Colours are sRGB numbers throughout: the scene goes straight to
 * the screen, so the last frame is exactly the app's colour and the artwork.
 */

export const screenVertex = /* glsl */ `
varying vec2 at;
uniform vec4 stage;
uniform vec2 wide;

void main() {
	// Units from the middle of the screen, before the camera's shake and zoom.
	at = (position.xy * wide * stage.w - stage.xy) / stage.z;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEART = /* glsl */ `
/** Distance to a heart about one unit tall around the origin (after Inigo Quilez). */
float heart(vec2 p) {
	p.x = abs(p.x);
	p.y += 0.57;
	if (p.y + p.x > 1.0) return length(p - vec2(0.25, 0.75)) - 0.35355;
	vec2 a = p - vec2(0.0, 1.0), b = p - 0.5 * max(p.x + p.y, 0.0);
	return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}`;

export const backdropFragment = /* glsl */ `
varying vec2 at;
uniform float now;
uniform float pixel;
uniform vec3 flat0;
/** How much of the night is left over the plain opening colour, and her light from below. */
uniform vec2 night;
/** Two taps on the glass: seconds since each. */
uniform vec2 taps;
/** The colours of this picture and the one before it: top, bottom, and the pattern's. */
uniform vec3 top[2];
uniform vec3 low[2];
uniform vec3 ink[2];
/** Rays, halftone, streaks to the side, lines to the middle. */
uniform vec4 effects[2];
/** Lines of dread from above. */
uniform float dread;
/** Where the new picture opens (x, y), how far, and whether it is there at all. */
uniform vec4 opening;
uniform vec2 middle;

const float TAU = 6.2831853;
float hash(float n) { return fract(sin(n * 91.345 + 3.7) * 47453.5453); }

vec3 picture(int i) {
	vec3 a, b, c;
	vec4 e;
	if (i == 0) { a = top[0]; b = low[0]; c = ink[0]; e = effects[0]; }
	else { a = top[1]; b = low[1]; c = ink[1]; e = effects[1]; }
	vec3 color = mix(b, a, smoothstep(-10.0, 9.0, at.y + sin(at.x * 0.16 + now * 0.7) * 1.1));
	vec2 d = at - middle;
	float r = length(d), turn = atan(d.y, d.x);
	if (e.x > 0.0) {
		float w = fract(turn / TAU * 14.0 + now * 0.16);
		float soft = pixel * 14.0 / (TAU * max(r, 0.3));
		float ray = smoothstep(0.25 - soft, 0.25 + soft, abs(w - 0.5));
		color = mix(color, c, ray * e.x * (0.55 + 0.45 * smoothstep(1.0, 14.0, r)));
	}
	if (e.y > 0.0) {
		vec2 g = mat2(0.7071, -0.7071, 0.7071, 0.7071) * (at + vec2(now * 0.5, now * 0.3)) / 0.52;
		float size = 0.46 * smoothstep(3.5, -11.5, at.y + sin(at.x * 0.3) * 0.8);
		float dots = smoothstep(pixel * 2.2, -pixel * 2.2, length(fract(g) - 0.5) - size);
		color = mix(color, vec3(1.0, 0.985, 0.99), dots * e.y * step(0.02, size));
	}
	if (e.z > 0.0) {
		float row = at.y * 2.6, n = floor(row);
		float speed = 34.0 + 30.0 * hash(n), x = at.x / (7.0 + 9.0 * hash(n + 7.0)) - now * speed / 9.0 + hash(n + 3.0) * 9.0;
		float dash = smoothstep(0.35, 0.95, fract(x)) * step(0.35, hash(floor(x) + n * 3.1));
		float thin = smoothstep(0.5, 0.18, abs(fract(row) - 0.5) / (0.35 + 0.65 * hash(n + 1.0)));
		color = mix(color, c, dash * thin * e.z * smoothstep(1.2, 7.5, abs(at.y - middle.y)));
	}
	if (e.w > 0.0) {
		float k = turn / TAU * 150.0, n = floor(k), beat = floor(now * 18.0);
		float start = 7.4 + 5.0 * hash(n + beat * 13.0);
		float line = smoothstep(0.5, 0.2, abs(fract(k) - 0.5) + 0.16) * smoothstep(start, start + 5.0, r) * step(0.4, hash(n * 1.7 + beat));
		color = mix(color, c, line * e.w);
	}
	return color;
}

void main() {
	vec3 color = flat0;
	if (night.x > 0.0) {
		vec3 dark = vec3(0.024, 0.012, 0.035);
		dark += vec3(1.0, 0.56, 0.78) * 0.3 * night.y * exp(-length((at + vec2(0.0, 12.5)) * vec2(0.62, 1.0)) * 0.24);
		for (int i = 0; i < 2; i++) {
			float t = i == 0 ? taps.x : taps.y;
			if (t > 0.0) {
				vec2 from = i == 0 ? vec2(-3.6, 0.9) : vec2(3.1, 2.1);
				float d = length(at - from), life = exp(-t * 4.6);
				vec3 paint = i == 0 ? vec3(1.0, 0.66, 0.84) : vec3(0.72, 0.8, 1.0);
				for (int k = 0; k < 3; k++) {
					float ring = d - (1.0 - exp(-max(0.0, t - float(k) * 0.05) * 5.0)) * (5.4 - float(k) * 1.5);
					dark += paint * life * (0.75 - 0.2 * float(k)) * (exp(-ring * ring * 90.0) + 0.24 * exp(-ring * ring * 5.0)) * step(float(k) * 0.05, t);
				}
				dark += paint * exp(-t * 15.0) * exp(-d * d * 2.0);
			}
		}
		color = mix(color, dark, night.x);
	}
	if (opening.w > 0.0) {
		// A cloud-edged hole, with a white and a pink rim.
		vec2 d = at - opening.xy;
		float edge = length(d) - opening.z * (1.0 + 0.055 * abs(sin(atan(d.y, d.x) * 7.0 + now * 1.4)));
		if (edge < 1.1 && opening.z > 0.0) {
			vec3 other = picture(1);
			if (edge > -pixel) {
				vec3 rim = mix(vec3(1.0), vec3(1.0, 0.56, 0.77), smoothstep(-pixel, pixel, edge - 0.55));
				color = mix(rim, night.x > 0.0 ? color : picture(0), smoothstep(1.1 - pixel * 2.0, 1.1, edge));
			} else color = other;
		} else if (night.x <= 0.0) color = picture(0);
	}
	if (dread > 0.0) {
		float k = at.x * 1.5, n = floor(k), wide = 0.2 + 0.6 * hash(n);
		float reach = 1.0 + 8.5 * hash(n + 5.0) * smoothstep(1.0, 12.0, abs(at.x - 1.0)) + 3.0 * hash(n + 9.0);
		float line = smoothstep(0.5, 0.36, abs(fract(k) - 0.5) / wide) * smoothstep(10.8 - reach * dread, 11.4 - reach * dread * 0.55, at.y);
		color = mix(color, vec3(0.27, 0.32, 0.66), line * 0.8 * dread);
	}
	gl_FragColor = vec4(color, 1.0);
}`;

/** A candy heart over the whole screen, with a heart-shaped hole in it; and, under the logo, the app's own colour in that hole. */
export const heartFragment = /* glsl */ `
varying vec2 at;
uniform float pixel;
/** Middle (x, y), size, and the size of the hole. */
uniform vec4 love;
uniform vec3 flat0;
${HEART}

void main() {
	float hole = love.w > 0.0 ? heart((at - love.xy) / love.w) * love.w : 1e3;
#ifdef HOLE
	if (hole > pixel) discard;
	gl_FragColor = vec4(flat0, 1.0);
#else
	vec2 p = (at - love.xy) / love.z;
	float d = heart(p) * love.z, rim = 0.26 + 0.012 * love.z;
	if (d > rim + pixel || hole < -pixel) discard;
	vec3 color = mix(vec3(1.0, 0.42, 0.68), vec3(1.0, 0.7, 0.86), smoothstep(-0.6, 0.5, p.y));
	color = mix(color, vec3(1.0, 0.92, 0.97), 0.75 * smoothstep(0.15, 0.1, length((p - vec2(-0.27, 0.3)) * vec2(1.0, 1.5))));
	color = mix(color, vec3(1.0, 0.985, 0.995), max(smoothstep(-pixel, pixel, d), smoothstep(pixel, -pixel, hole - 0.2 - 0.012 * love.w)));
	gl_FragColor = vec4(color, 1.0) * smoothstep(rim + pixel, rim - pixel, d) * smoothstep(-pixel, pixel, hole);
#endif
}`;

export const candyVertex = /* glsl */ `
uniform vec4 stage;
uniform vec2 wide;
varying vec3 spot;
varying vec3 facing;
varying vec3 seen;
#ifdef FACES
varying vec3 ink;
#endif

void main() {
	spot = position;
	facing = normalize(mat3(modelMatrix) * normal);
	vec4 world = modelMatrix * vec4(position, 1.0);
	seen = cameraPosition - world.xyz;
	gl_Position = projectionMatrix * viewMatrix * world;
	gl_Position.xy = gl_Position.xy * stage.z + stage.xy / stage.w / wide * gl_Position.w;
#ifdef FACES
	ink = color;
#endif
}`;

export const candyFragment = /* glsl */ `
uniform float candy;
uniform float light;
uniform float sweep;
uniform float shine;
varying vec3 spot;
varying vec3 facing;
varying vec3 seen;
#ifdef FACES
varying vec3 ink;
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
#endif

void main() {
#ifdef FACES
	vec3 art = srgb(ink);
	float hi = max(art.r, max(art.g, art.b)), lo = min(art.r, min(art.g, art.b));
	float red = smoothstep(0.12, 0.4, hi - lo);
	vec3 sweet = mix(mix(vec3(0.93, 0.72, 0.9), vec3(1.0, 0.97, 0.98), smoothstep(0.25, 0.95, hi)), mix(vec3(0.84, 0.08, 0.36), vec3(1.0, 0.36, 0.56), smoothstep(0.2, 0.85, hi)), red);
#else
	vec3 art = vec3(13.0 / 255.0);
	vec3 sweet = mix(vec3(0.42, 0.08, 0.27), vec3(0.62, 0.17, 0.42), smoothstep(-0.9, 0.0, spot.z));
#endif
	vec3 color = art;
	if (candy > 0.0) {
		// A soft curve over the flat faces: poured sugar, not cut metal.
		vec3 n = normalize(facing + vec3(0.24 * sin(spot.x * 1.3 + 0.6), 0.26 * sin(spot.y * 1.5), 0.25));
		vec3 v = normalize(seen);
		vec3 mirror = reflect(-v, n);
		float lamp = smoothstep(0.2, 0.05, abs(mirror.y - 0.52 - 0.06 * sin(spot.x * 0.9 + light))) * smoothstep(0.75, 0.35, abs(mirror.x + 0.12));
		float dot1 = pow(max(dot(n, normalize(v + vec3(-0.5 + 0.2 * sin(light), 0.75, 0.6))), 0.0), 90.0);
		float rim = pow(1.0 - max(dot(n, v), 0.0), 2.6);
		vec3 gloss = sweet * (0.9 + 0.16 * n.y) + vec3(1.0, 0.55, 0.78) * rim * 0.4 + vec3(1.0) * (lamp * 0.42 + dot1 * 0.8);
		color = mix(art, min(gloss, vec3(1.0)), candy);
	}
	float band = (spot.x * 0.8 + spot.y * 0.6 - sweep) / 0.8;
	color += shine * exp(-band * band) * vec3(0.55, 0.45, 0.52);
	gl_FragColor = vec4(color, 1.0);
}`;

/** The white sticker the logo is on. */
export const stickerVertex = /* glsl */ `
uniform vec4 stage;
uniform vec2 wide;
uniform vec2 push;

void main() {
	gl_Position = projectionMatrix * viewMatrix * (modelMatrix * vec4(position, 1.0) + vec4(push, 0.0, 0.0));
	gl_Position.xy = gl_Position.xy * stage.z + stage.xy / stage.w / wide * gl_Position.w;
}`;

export const stickerFragment = /* glsl */ `
uniform vec4 paint;
uniform float sticker;

void main() {
	gl_FragColor = vec4(paint.rgb, 1.0) * paint.a * sticker;
}`;
