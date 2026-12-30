import {
	Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial,
	PlaneGeometry, PMREMGenerator, RedFormat, RepeatWrapping, Scene, Vector2, Vector4, type WebGLRenderer,
} from "three";
import { LOGO_PIECES } from "../../logo.ts";
import { seededRandom } from "../../timeline.ts";

const CARD_POWER = 1.0;
const BRUSH_DEPTH = 0.061;
const CHANNEL_POWER = 1.0;
const WAVE_POWER = 0.44;
const SHEEN_POWER = 0.32;
const FAN_POWER = 1.9;
const FAN_TIGHTNESS = "60.0";
const CARDS = [
	// Centre, dimensions, roll and radiance. The camera sees the narrow left
	// card in the faces and the two grazing cards in the turned shoulders.
	[-2.7, 1.2, 10, 0.92, 14, -0.38, 3.3],
	[3.6, -2.8, 10, 8, 0.62, 0.32, 1.65],
	[-8, 6, 1.1, 1.4, 14, 0.24, 5.8],
	[10, -1, 0.6, 1.1, 10, -0.35, 4.1],
	[0, 9, -4, 13, 1.6, 0, 2.4],
	[-1, -7, -6, 9, 1.2, 0.1, 1.45],
] as const;

export function studio(renderer: WebGLRenderer) {
	const room = new Scene();
	room.background = new Color(0.022, 0.02, 0.021);
	const card = new PlaneGeometry();
	const materials: MeshBasicMaterial[] = [];
	const generator = new PMREMGenerator(renderer);
	try {
		for (const [x, y, z, width, height, roll, power] of CARDS) {
			const color = new Color(1, 0.962, 0.945).multiplyScalar(power * CARD_POWER);
			const material = new MeshBasicMaterial({ color, toneMapped: false });
			materials.push(material);
			const mesh = new Mesh(card, material);
			mesh.position.set(x, y, z);
			mesh.lookAt(0, 0, 0);
			mesh.rotateZ(roll);
			mesh.scale.set(width, height, 1);
			room.add(mesh);
		}
		return generator.fromScene(room, 0.022);
	} finally {
		generator.dispose();
		card.dispose();
		for (const m of materials) m.dispose();
	}
}

// Mips integrate the circular brush marks as they become smaller than a pixel.
export function brushing(): DataTexture {
	const random = seededRandom(0x52454143);
	const data = new Uint8Array(1024 * 64);
	for (let x = 0; x < 1024; x++) {
		const grain = 0.66 * random() + 0.13 * Math.sin(x * 0.27);
		for (let y = 0; y < 64; y++) data[y * 1024 + x] = 255 * (0.13 + grain + 0.08 * random());
	}
	const texture = new DataTexture(data, 1024, 64, RedFormat);
	texture.wrapS = texture.wrapT = RepeatWrapping;
	texture.generateMipmaps = true;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.magFilter = LinearFilter;
	texture.needsUpdate = true;
	return texture;
}

export function controls() {
	return {
		brush: { value: brushing() },
		brushDepth: { value: BRUSH_DEPTH }, fanPower: { value: FAN_POWER }, channelPower: { value: CHANNEL_POWER }, wavePower: { value: WAVE_POWER },
		backdrop: { value: new Color() }, arms: { value: new Float32Array(6) }, jawShadow: { value: 0 },
		packet: { value: 0 }, charging: { value: 0 }, wave: { value: 0 }, current: { value: 0 },
		ages: { value: new Vector4() },
		pilot: { value: 0 }, shaft: { value: 0 }, marks: { value: 0 }, scan: { value: 0 },
		stroke: { value: 0 }, finish: { value: 0 }, sheen: { value: 0 }, sheenPower: { value: SHEEN_POWER },
		sweep: { value: 0 }, pose: { value: Array.from({ length: LOGO_PIECES }, () => new Vector4()) },
		bloomStep: { value: new Vector2() }, bloomGain: { value: 0 },
	};
}
type Controls = ReturnType<typeof controls>;

const metalVaryings = /* glsl */`
	uniform vec4 drive; // spread, visibility, time since lock, local rotation
	uniform float arms[6];
	varying vec4 vCut;
	varying vec3 vStock;
	varying vec2 vBed;
`;

const metalVertex = /* glsl */`
	#include <begin_vertex>
	#ifdef JAWS
		transformed.xy += slide.xy * arms[int(slide.z)];
	#else
		transformed.xy += slide.xy * drive.x;
	#endif
	vCut = surface;
	vStock = position;
	float c = cos(drive.w), s = sin(drive.w);
	vBed = mat2(c, s, -s, c) * transformed.xy;
`;

const metalSurface = /* glsl */`
	float radius = length(vStock.xy);
	vec2 radial = vStock.xy / radius;
	float grain = texture2D(brush, vec2(radius * 0.18, radial.y * 0.85 + radial.x * 0.37)).r - 0.5;
	roughnessFactor = vCut.x + grain * brushDepth * 2.0;
	metalnessFactor = vCut.y;
	#include <normal_fragment_begin>
	normal = normalize(normal + (normalMatrix * vec3(radial, 0.0)) * grain * brushDepth);
`;

// Shadow of the closest jaw, projected onto the supporting bed. The actual
// offset of each jaw is also used here during the three paired closures.
const metalLight = /* glsl */`
	// Metal turned on a lathe throws light back in fans, opposite each lamp:
	// they stay with the lamps while the metal turns under them.
	vec3 lay = normalize(normalMatrix * vec3(-radial.y, radial.x, 0.0));
	vec3 toEye = normalize(vViewPosition);
	float fans = 0.0;
	for (int i = 0; i < 2; i++) {
		vec3 lamp = i == 0 ? vec3(-0.52, 0.72, 0.62) : vec3(0.78, -0.42, 0.7);
		vec3 h = normalize(normalize(mat3(viewMatrix) * lamp) + toEye);
		float across2 = dot(lay, h);
		fans += (i == 0 ? 1.0 : 0.55) * pow(max(0.0, 1.0 - across2 * across2), FAN_TIGHTNESS) * smoothstep(0.35, 0.95, dot(normal, h));
	}
	outgoingLight += diffuseColor.rgb * fans * fanPower * envMapIntensity * smoothstep(0.7, 0.86, vCut.y) * (1.0 + 1.5 * grain);
	float r = length(vBed);
	float angle = atan(vBed.y, vBed.x);
	float tooth = floor(angle * 6.0 / PI2 + 0.5);
	float axis = tooth * PI2 / 6.0;
	float contact = 1.0;
	#ifndef JAWS
		float shift = arms[int(mod(tooth, 6.0))];
		float along = r * cos(angle - axis) - shift;
		float across = abs(r * sin(angle - axis)) - 0.058 * along;
		float edge = max(across, abs(along - 8.98) - 2.14);
		contact -= 0.83 * (1.0 - smoothstep(-0.04, 0.39, edge)) * jawShadow;
		// Recesses under the raised registers lose sight of the strip lights.
		float shoulder = min(abs(radius - 11.08), abs(radius - 8.42));
		contact *= 0.56 + 0.44 * smoothstep(0.04, 0.41, shoulder + drive.x);
	#endif

	float bevel = 1.0 - abs(dot(normal, normalMatrix[2]));
	float front = 1.0 - smoothstep(0.14, 1.43, abs(wave - r));
	float path = abs(atan(vStock.y, vStock.x));
	float arrival = drive.z - path * 0.077;
	float lock = smoothstep(0.0, 0.026, arrival) * (1.0 - smoothstep(0.026, 0.15, arrival));
	float idle = smoothstep(0.0, 0.065, arrival);
	// Reflected pulses travel in spindle space, even on a still-turning neighbour.
	vec4 elapsed = ages - abs(angle) * 0.077;
	vec4 echo = smoothstep(0.0, 0.04, elapsed) * (1.0 - smoothstep(0.04, 0.18, elapsed));
	float spill = dot(echo, 1.0 - smoothstep(0.15, 1.84, abs(r - vec4(11.55, 10.7, 9.06, 7.24))));
	float phase = packet - (13.0 - r) * 0.153 - 0.19 * (1.0 - cos(6.0 * angle));
	float train = charging * (1.0 - smoothstep(0.018, 0.215, abs(fract(phase + 0.5) - 0.5)));
	float energy = idle * current + 1.28 * lock + 0.84 * train + 2.4 * front;
	vec3 red = vec3(0.807, 0.001, 0.026);
	vec3 hot = mix(red, vec3(1.0, 0.075, 0.09), saturate(energy - 0.4));
	vec3 glow = hot;
	hot = mix(hot, vec3(1.0, 0.61, 0.6), smoothstep(2.2, 3.0, energy));
	float bounce = (0.08 + 0.92 * bevel) * (0.11 * lock + 0.15 * spill + 0.072 * train + wavePower * front);
	outgoingLight = outgoingLight * vCut.w * (1.0 + 0.45 * front) + glow * bounce;
	outgoingLight += hot * vCut.z * channelPower * energy;
	contact *= mix(1.0, 0.22, smoothstep(13.0, 24.0, r));
	outgoingLight = mix(backdrop, outgoingLight * contact, drive.y);
	#include <opaque_fragment>
`;

export function metal(u: Controls, drive: Vector4, jaws: boolean): MeshStandardMaterial {
	const m = new MeshStandardMaterial({ vertexColors: true });
	m.defines = { ...m.defines, FAN_TIGHTNESS, ...(jaws ? { JAWS: 1 } : {}) };
	m.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, u, { drive: { value: drive } });
		shader.vertexShader = metalVaryings + `
			attribute vec4 surface;
			attribute vec3 slide;
		` + shader.vertexShader.replace("#include <begin_vertex>", metalVertex);
		shader.fragmentShader = metalVaryings + `
			uniform sampler2D brush;
			uniform vec4 ages;
			uniform mat3 normalMatrix;
			uniform float brushDepth, fanPower, channelPower, wavePower, wave, packet, charging, current, jawShadow;
			uniform vec3 backdrop;
		` + shader.fragmentShader
			.replace("#include <normal_fragment_begin>", metalSurface)
			.replace("#include <opaque_fragment>", metalLight);
	};
	m.customProgramCacheKey = () => "reactor-metal";
	return m;
}

const artVaryings = /* glsl */`
	varying float vReveal;
	varying vec3 vArt;
`;
const artNormal = /* glsl */`
	#include <beginnormal_vertex>
	vec4 seat = pose[int(piece)];
	vReveal = seat.w;
	float tilt = piece < 1.5 ? -seat.x * 0.145 : seat.z * 0.051;
	float c = cos(tilt), s = sin(tilt);
	mat2 hinge = mat2(c, s, -s, c);
	objectNormal.xz = hinge * objectNormal.xz;
`;
const artPosition = /* glsl */`
	#include <begin_vertex>
	transformed.xz = hinge * transformed.xz;
	transformed += seat.xyz;
	if (vReveal <= 0.0) transformed.z = 100.0;
	vArt = transformed;
`;
const artLight = /* glsl */`
	#ifdef USE_COLOR
		vec3 enamel = diffuseColor.rgb * (0.73 + 0.11 * normal.z) + 0.28 * min(outgoingLight, vec3(1.8));
		float d = abs(vArt.x + 0.34 * vArt.y - sweep);
		float strip = (1.0 - smoothstep(0.015, 0.32, d)) * sheen * sheenPower;
		outgoingLight = mix(diffuseColor.rgb, enamel, finish) + vec3(1.0, 0.91, 0.91) * strip;
	#else
		outgoingLight = mix(diffuseColor.rgb, outgoingLight * 0.55 + diffuseColor.rgb * 0.42, finish);
	#endif
	outgoingLight = mix(backdrop, outgoingLight, vReveal);
	#include <opaque_fragment>
`;

export function artwork(u: Controls, faces: boolean): MeshStandardMaterial {
	const m = new MeshStandardMaterial({
		vertexColors: faces, color: faces ? 0xffffff : 0x0d0d0d,
		roughness: faces ? 0.29 : 0.45, metalness: faces ? 0.32 : 0.66,
	});
	m.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, u);
		shader.vertexShader = artVaryings + `
			attribute float piece;
			uniform vec4 pose[${LOGO_PIECES}];
		` + shader.vertexShader.replace("#include <beginnormal_vertex>", artNormal)
			.replace("#include <begin_vertex>", artPosition);
		shader.fragmentShader = artVaryings + `
			uniform float finish, sweep, sheen, sheenPower;
			uniform vec3 backdrop;
		` + shader.fragmentShader
			.replace("#include <color_fragment>", `#include <color_fragment>
				if (finish == 0.0) {
					gl_FragColor = diffuseColor;
					return;
				}
			`)
			.replace("#include <opaque_fragment>", artLight);
	};
	m.customProgramCacheKey = () => "reactor-artwork";
	return m;
}
