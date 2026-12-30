import {
	BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, OneFactor,
	OneMinusSrcAlphaFactor, ShaderMaterial, Texture, Vector2, Vector3, Vector4, type Scene,
} from "three";
import { MAX_JOINTS, POSES, type Muscle, type PoseId } from "./poses.ts";

/**
 * Turns Mochi's drawings into a puppet: one grid, bent in the vertex shader.
 * Colours stay in sRGB with premultiplied alpha all the way, as the drawings
 * were made, so nothing changes their paint.
 */

/** Premultiplied "over", used by everything flat in this scene. */
export const OVER = {
	transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: DoubleSide,
	blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
} as const;

/** How she stands at one moment; angles in radians, lengths in units (the screen is 21.58 tall). */
export type Stance = {
	pose: PoseId;
	visible: boolean;
	/** The middle of the drawing's bottom edge. */
	x: number;
	y: number;
	/** How tall the drawing is. */
	height: number;
	angle: number;
	/** Above 1 she stretches (and gets thinner), below 1 she squashes. */
	stretch: number;
	/** Her top lags behind to the side, in units. */
	sway: number;
	readonly muscles: Record<Muscle, number>;
	readonly look: Vector2;
	/** 0 is the drawing's own face, 1 and 2 the others. */
	face: number;
	shadow: number;
	/** Drawn over the logo, or behind it. */
	front: boolean;
};

export const newStance = (): Stance => ({
	pose: "peek", visible: false, x: 0, y: 0, height: 1, angle: 0, stretch: 1, sway: 0,
	muscles: { earLeft: 0, earRight: 0, curl: 0, tailLeft: 0, tailRight: 0, armLeft: 0, armRight: 0, head: 0, restLeft: 0, restRight: 0 },
	look: new Vector2(), face: 0, shadow: 1, front: false,
});

const vertexShader = /* glsl */ `
uniform vec4 areas[${MAX_JOINTS}];
uniform vec3 joints[${MAX_JOINTS}];
uniform vec4 place;
uniform vec3 body;
uniform vec4 stage;
uniform float aspect;
uniform vec2 offset;
varying vec2 at;

void main() {
	at = position.xy;
	// Heights of the drawing, so that a turn stays a turn.
	vec2 rest = vec2(position.x * aspect, position.y);
	vec2 p = rest;
	for (int i = 0; i < ${MAX_JOINTS}; i++) {
		vec2 d = (at - areas[i].xy) / areas[i].zw;
		float hold = smoothstep(1.0, 0.25, length(d));
		float a = joints[i].z * hold;
		vec2 r = rest - vec2(joints[i].x * aspect, joints[i].y);
		p += vec2(cos(a) * r.x - sin(a) * r.y, sin(a) * r.x + cos(a) * r.y) - r;
	}
	// From the middle of the bottom edge, y up.
	p = vec2(p.x - 0.5 * aspect, 1.0 - p.y) * place.z;
	p *= vec2(1.0 / sqrt(body.x), body.x);
	float up = p.y / place.z;
	p.x += body.y * up * up;
	float c = cos(place.w), s = sin(place.w);
	p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + place.xy + offset;
	gl_Position = vec4((p * stage.z + stage.xy) / stage.w * vec2(1.0 / body.z, 1.0), 0.0, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D drawing;
uniform vec4 eyes;
uniform vec2 iris;
uniform vec2 look;
uniform vec3 dim;
varying vec2 at;
#ifdef FACES
uniform sampler2D faces;
uniform vec4 faceArea;
uniform vec2 face;
#endif

vec4 mochi(vec2 p) {
	vec2 q = p;
#ifdef EYES
	vec2 l = (p - eyes.xy) / iris, r = (p - eyes.zw) / iris;
	q -= look * (smoothstep(1.0, 0.45, length(l)) + smoothstep(1.0, 0.45, length(r)));
#endif
	vec4 c = texture2D(drawing, q);
#ifdef FACES
	vec2 f = (p - faceArea.xy) / faceArea.zw;
	float hold = step(0.5, face.x) * smoothstep(1.0, 0.86, length(f * 2.0 - 1.0));
	if (hold > 0.0) c = mix(c, texture2D(faces, vec2((clamp(f.x, 0.01, 0.99) + face.x - 1.0) / face.y, f.y)), hold);
#endif
	return c;
}

void main() {
#ifdef SHADOW
	gl_FragColor = vec4(dim, 1.0) * texture2D(drawing, at, 2.5).a * look.x;
#else
	gl_FragColor = mochi(at);
#endif
	if (gl_FragColor.a < 0.004) discard;
}`;

const COLUMNS = 44;
const ROWS = 48;

function grid(): BufferGeometry {
	const position = new Float32Array((COLUMNS + 1) * (ROWS + 1) * 3);
	const index: number[] = [];
	for (let y = 0; y <= ROWS; y++) {
		for (let x = 0; x <= COLUMNS; x++) {
			const i = y * (COLUMNS + 1) + x;
			position[i * 3] = x / COLUMNS;
			position[i * 3 + 1] = y / ROWS;
			if (x < COLUMNS && y < ROWS) index.push(i, i + 1, i + COLUMNS + 1, i + 1, i + COLUMNS + 2, i + COLUMNS + 1);
		}
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(position, 3));
	geometry.setIndex(index);
	return geometry;
}

/** The page may not fetch, so a picture's bytes are read out of its data URL. */
export async function readDrawing(url: string, scale: number): Promise<Texture> {
	const [head = "", body = ""] = url.split(",", 2);
	const text = atob(body);
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
	const blob = new Blob([bytes], { type: head.slice(5).split(";")[0] ?? "" });
	let bitmap = await createImageBitmap(blob, { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
	if (scale < 1) {
		const whole = bitmap;
		bitmap = await createImageBitmap(whole, { resizeWidth: Math.round(whole.width * scale), resizeHeight: Math.round(whole.height * scale), resizeQuality: "high", premultiplyAlpha: "premultiply" });
		whole.close();
	}
	const texture = new Texture(bitmap);
	texture.flipY = false;
	texture.colorSpace = NoColorSpace;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.magFilter = LinearFilter;
	texture.needsUpdate = true;
	return texture;
}

export class Puppet {
	readonly #geometry = grid();
	readonly #materials: ShaderMaterial[] = [];
	readonly #mesh: Mesh<BufferGeometry, ShaderMaterial>;
	readonly #shade: Mesh<BufferGeometry, ShaderMaterial>;
	readonly #kinds: Readonly<Record<"plain" | "eyes" | "faces" | "both", ShaderMaterial>>;
	readonly #drawings: ReadonlyMap<PoseId, Texture>;
	readonly #faces: ReadonlyMap<PoseId, Texture>;
	readonly #u;

	/** `stage` is shared by everything flat: shift x and y, zoom, half the screen's height; `wide` its width over its height. */
	constructor(world: Scene, drawings: ReadonlyMap<PoseId, Texture>, faces: ReadonlyMap<PoseId, Texture>, stage: { value: Vector4 }) {
		this.#drawings = drawings;
		this.#faces = faces;
		this.#u = {
			areas: { value: Array.from({ length: MAX_JOINTS }, () => new Vector4()) },
			joints: { value: Array.from({ length: MAX_JOINTS }, () => new Vector3()) },
			place: { value: new Vector4() }, body: { value: new Vector3(1, 0, 1) }, stage, aspect: { value: 1 }, offset: { value: new Vector2() },
			drawing: { value: null as Texture | null }, faces: { value: null as Texture | null },
			eyes: { value: new Vector4() }, iris: { value: new Vector2(1, 1) }, look: { value: new Vector2() }, dim: { value: new Vector3() },
			faceArea: { value: new Vector4() }, face: { value: new Vector2() },
		};
		const make = (defines: Record<string, number>, own = {}): ShaderMaterial => {
			const material = new ShaderMaterial({ vertexShader, fragmentShader, defines, uniforms: { ...this.#u, ...own }, ...OVER });
			this.#materials.push(material);
			return material;
		};
		this.#kinds = { plain: make({}), eyes: make({ EYES: 1 }), faces: make({ FACES: 1 }), both: make({ EYES: 1, FACES: 1 }) };
		const shadow = make({ SHADOW: 1 }, { offset: { value: new Vector2(0.28, -0.34) }, look: { value: new Vector2() }, dim: { value: new Vector3(0.42, 0.16, 0.5) } });
		this.#shade = new Mesh(this.#geometry, shadow);
		this.#mesh = new Mesh(this.#geometry, this.#kinds.plain);
		for (const mesh of [this.#shade, this.#mesh]) {
			mesh.frustumCulled = false;
			world.add(mesh);
		}
	}

	/** Every version of the shader once, so none has to be compiled in the middle of the show. */
	get materials(): readonly ShaderMaterial[] {
		return this.#materials;
	}

	draw(s: Stance, wide: number, order: number): void {
		this.#mesh.visible = s.visible;
		this.#shade.visible = s.visible && s.shadow > 0;
		if (!s.visible) return;
		const pose = POSES[s.pose], u = this.#u;
		for (let i = 0; i < MAX_JOINTS; i++) {
			const joint = pose.joints[i];
			if (joint) {
				u.areas.value[i]!.fromArray(joint.area);
				u.joints.value[i]!.set(joint.pivot[0], joint.pivot[1], s.muscles[joint.muscle]);
			} else {
				u.areas.value[i]!.set(-9, -9, 1, 1);
				u.joints.value[i]!.set(0, 0, 0);
			}
		}
		u.place.value.set(s.x, s.y, s.height, s.angle);
		u.body.value.set(s.stretch, s.sway, wide);
		u.aspect.value = pose.width / pose.height;
		u.drawing.value = this.#drawings.get(s.pose) ?? null;
		if (pose.eyes) {
			u.eyes.value.set(pose.eyes.left[0], pose.eyes.left[1], pose.eyes.right[0], pose.eyes.right[1]);
			u.iris.value.fromArray(pose.eyes.size);
			u.look.value.copy(s.look);
		}
		if (pose.face) {
			u.faces.value = this.#faces.get(s.pose) ?? null;
			u.faceArea.value.fromArray(pose.face.area);
			u.face.value.set(s.face, pose.face.count);
		}
		this.#mesh.material = this.#kinds[pose.eyes ? (pose.face ? "both" : "eyes") : pose.face ? "faces" : "plain"];
		(this.#shade.material.uniforms["look"]!.value as Vector2).x = 0.3 * s.shadow;
		this.#shade.renderOrder = order;
		this.#mesh.renderOrder = order + 0.1;
	}

	dispose(): void {
		this.#geometry.dispose();
		for (const material of this.#materials) material.dispose();
		for (const texture of [...this.#drawings.values(), ...this.#faces.values()]) {
			(texture.image as ImageBitmap).close();
			texture.dispose();
		}
	}
}
