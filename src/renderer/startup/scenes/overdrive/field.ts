import { DataTexture, LinearFilter } from "three";
import { LOGO_SILHOUETTES, LOGO_SIZE } from "../../logo-data.ts";

export const FIELD_SIZE = 256;
export const FIELD_WIDTH = 12;
const N = FIELD_SIZE;
const STEP = FIELD_WIDTH / N;
// Allow for rasterisation, bilinear interpolation and the distance approximation.
const GUARD = 2;
export const FIELD_SCALE = 64;

export function makeField(): DataTexture {
	const inside = new Uint8Array(N * N);
	const distance = new Float32Array(N * N).fill(N);
	const rgba = new Uint8Array(N * N * 4);
	const crossings: number[] = [];
	// Scan-convert each path separately. Shared pixel edges disappear in the union.
	for (let y = 0; y < N; y++) {
		const sy = LOGO_SIZE / 2 - (y + 0.5 - N / 2) * STEP * 100;
		for (const { points } of LOGO_SILHOUETTES) {
			crossings.length = 0;
			for (let i = 0; i < points.length; i++) {
				const [ax, ay] = points[i]!, [bx, by] = points[(i + 1) % points.length]!;
				if ((ay > sy) === (by > sy)) continue;
				const sx = ax + (sy - ay) * (bx - ax) / (by - ay);
				crossings.push(Math.ceil((sx - LOGO_SIZE / 2) / (100 * STEP) + N / 2 - 0.5));
			}
			crossings.sort((a, b) => a - b);
			for (let j = 0; j < crossings.length; j += 2) inside.fill(1, y * N + crossings[j]!, y * N + crossings[j + 1]!);
		}
	}

	// Two chamfer sweeps from the boundary, then central differences for the flow.
	for (const step of [1, -1]) {
		for (let j = 0; j < N * N; j++) {
			const k = step === 1 ? j : N * N - 1 - j;
			const a = k - step, b = k - N * step;
			if (inside[k] !== (inside[a] ?? 0) || inside[k] !== (inside[b] ?? 0)) distance[k] = 0.5;
			else distance[k] = Math.min(distance[k]!, (distance[a] ?? N) + 1, (distance[b] ?? N) + 1,
				(distance[b - 1] ?? N) + Math.SQRT2, (distance[b + 1] ?? N) + Math.SQRT2);
		}
	}
	for (let k = 0; k < distance.length; k++) if (inside[k]) distance[k] = -distance[k]!;
	for (let k = 0; k < distance.length; k++) {
		const dx = (distance[k + 1] ?? 0) - (distance[k - 1] ?? 0);
		const dy = (distance[k + N] ?? 0) - (distance[k - N] ?? 0);
		const norm = 127 / Math.max(0.001, Math.sqrt(dx * dx + dy * dy));
		rgba[k * 4] = Math.max(0, Math.min(255, Math.round(128 + (distance[k]! - GUARD) * STEP * FIELD_SCALE)));
		rgba[k * 4 + 1] = Math.round(128 + dx * norm);
		rgba[k * 4 + 2] = Math.round(128 + dy * norm);
		rgba[k * 4 + 3] = 255;
	}
	const texture = new DataTexture(rgba, N, N);
	texture.magFilter = texture.minFilter = LinearFilter;
	texture.needsUpdate = true;
	return texture;
}

export const fieldGLSL = /* glsl */`
	uniform sampler2D field;
	vec3 sampleField(vec2 p) {
		vec3 f = texture2D(field, p / ${FIELD_WIDTH.toFixed(1)} + 0.5).rgb * 255.0 - 128.0;
		float outside = max(abs(p.x), abs(p.y)) - ${(FIELD_WIDTH / 2).toFixed(1)};
		return vec3(f.x / ${FIELD_SCALE.toFixed(1)} + max(0.0, outside), f.yz / 127.0);
	}
`;
