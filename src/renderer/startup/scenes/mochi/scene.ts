import {
	BufferAttribute, BufferGeometry, Color, Mesh, PerspectiveCamera, Scene, ShaderMaterial, Shape, ShapeGeometry, Vector2, Vector3, Vector4, WebGLRenderer,
	type CanvasTexture, type Texture,
} from "three";
import { logoBody, logoFaces, outlineOf } from "../../logo.ts";
import { LOGO_SILHOUETTES } from "../../logo-data.ts";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { easeOut, pulse, smooth, span } from "../../timeline.ts";
import { DRAWINGS, FACES } from "./art/index.ts";
import { Batch } from "./batch.ts";
import { CUES as C } from "./cues.ts";
import { cameraAt, heartAt, logoAt, newLogo, stanceAt, VIEW_HEIGHT } from "./motion.ts";
import type { PoseId } from "./poses.ts";
import { newStance, OVER, Puppet, readDrawing } from "./puppet.ts";
import { backdropFragment, candyFragment, candyVertex, heartFragment, screenVertex, stickerFragment, stickerVertex } from "./shaders.ts";
import { Show } from "./show.ts";
import { drawStickers } from "./stickers.ts";

/** One painted background: from when, its colours (top, bottom, pattern), its patterns, where it opens from and how long that takes. */
type Picture = { readonly at: number; readonly top: string; readonly low: string; readonly ink: string; readonly effects: readonly [rays: number, dots: number, streaks: number, focus: number]; readonly from: readonly [number, number]; readonly takes: number };

const PICTURES: readonly Picture[] = [
	{ at: C.jump, top: "#ffd0e6", low: "#ff9ac7", ink: "#ffe3f0", effects: [0.9, 0.85, 0, 0], from: [0, -7], takes: 0.3 },
	{ at: C.wink, top: "#ffe2bf", low: "#ffaed2", ink: "#ffffff", effects: [0, 0.8, 0, 0.75], from: [1, 1], takes: 0.2 },
	{ at: C.present, top: "#cbe6ff", low: "#dccbff", ink: "#f1f4ff", effects: [0.6, 0.9, 0, 0], from: [6, -4], takes: 0.26 },
	{ at: C.shock, top: "#d6dcff", low: "#8f9be6", ink: "#ffffff", effects: [0, 0, 0, 1], from: [5, 2], takes: 0.05 },
	{ at: C.dive, top: "#ffd9b8", low: "#ff9fb8", ink: "#ffffff", effects: [0, 0.5, 1, 0], from: [12, -5], takes: 0.12 },
	{ at: C.catch, top: "#fff0cc", low: "#ffc6da", ink: "#fff9ea", effects: [0.9, 0.9, 0, 0], from: [-3.4, -1.5], takes: 0.16 },
	{ at: C.magic, top: "#8b78ee", low: "#ff9ed8", ink: "#a893f8", effects: [0.7, 0.45, 0, 0], from: [0, -1], takes: 0.24 },
	{ at: C.burst - 0.06, top: "#ff86bb", low: "#ff86bb", ink: "#ff86bb", effects: [0, 0, 0, 0], from: [0, 0], takes: 0.001 },
	{ at: C.burst, top: "#fff2da", low: "#ffa9d0", ink: "#ffd9ea", effects: [0.9, 0.9, 0, 0], from: [0, 0], takes: 0.15 },
];

const colorOf = (hex: string): Vector3 => new Vector3().setFromColor(new Color(hex).convertLinearToSRGB());

/** The smallest outline round the whole logo, as a sticker has it. */
function stickerShape(margin: number): ShapeGeometry {
	const points = LOGO_SILHOUETTES.flatMap((s) => s.points.map(([x, y]) => [x, y] as const)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const half = (list: readonly (readonly [number, number])[]): (readonly [number, number])[] => {
		const hull: (readonly [number, number])[] = [];
		for (const p of list) {
			for (; hull.length > 1; hull.pop()) {
				const a = hull[hull.length - 2]!, b = hull[hull.length - 1]!;
				if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
			}
			hull.push(p);
		}
		hull.pop();
		return hull;
	};
	return new ShapeGeometry(new Shape(outlineOf([...half(points), ...half([...points].reverse())], margin)));
}

export class MochiScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.1, 200);
	readonly #world = new Scene();
	readonly #detail: number;
	readonly #meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
	readonly #stance = newStance();
	readonly #state = newLogo();
	readonly #show: Show;
	readonly #hearts: readonly Mesh<BufferGeometry, ShaderMaterial>[];
	readonly #logo: readonly Mesh<BufferGeometry, ShaderMaterial>[];
	readonly #backing: readonly Mesh<BufferGeometry, ShaderMaterial>[];
	readonly #colors = PICTURES.map((p) => [colorOf(p.top), colorOf(p.low), colorOf(p.ink)] as const);
	#aspect = 1;
	#puppet: Puppet | null = null;
	#back: Batch | null = null;
	#front: Batch | null = null;
	#sheet: CanvasTexture | null = null;
	readonly #u = {
		/** Shift x and y, zoom, half the screen's height. */
		stage: { value: new Vector4(0, 0, 1, VIEW_HEIGHT / 2) }, wide: { value: new Vector2(1, 1) }, now: { value: 0 }, pixel: { value: 0.02 },
		flat0: { value: new Vector3() }, night: { value: new Vector2() }, taps: { value: new Vector2() },
		top: { value: [new Vector3(), new Vector3()] }, low: { value: [new Vector3(), new Vector3()] }, ink: { value: [new Vector3(), new Vector3()] },
		effects: { value: [new Vector4(), new Vector4()] }, dread: { value: 0 }, opening: { value: new Vector4() }, middle: { value: new Vector2() },
		love: { value: new Vector4() }, candy: { value: 1 }, light: { value: 0 }, sweep: { value: 0 }, shine: { value: 0 }, sticker: { value: 0 },
	};

	constructor({ canvas, quality, background }: SceneOptions) {
		this.#renderer = new WebGLRenderer({ canvas, antialias: quality.samples > 0, powerPreference: "high-performance" });
		this.#detail = quality.detail;
		this.#show = new Show(quality.detail);
		this.#u.flat0.value.copy(colorOf(background));
		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const flat = { uniforms: this.#u, depthTest: false, depthWrite: false, toneMapped: false };
		this.#mesh(triangle, new ShaderMaterial({ ...flat, vertexShader: screenVertex, fragmentShader: backdropFragment, transparent: true }), 0);
		const heart = { ...OVER, uniforms: this.#u, vertexShader: screenVertex, fragmentShader: heartFragment };
		// The candy covers everything; the app's colour in its hole is just under the logo.
		this.#hearts = [this.#mesh(triangle, new ShaderMaterial(heart), 40), this.#mesh(triangle, new ShaderMaterial({ ...heart, defines: { HOLE: 1 } }), 22.5)];
		const paper = (margin: number, paint: Vector4, push: Vector2, order: number): Mesh<BufferGeometry, ShaderMaterial> =>
			this.#mesh(stickerShape(margin), new ShaderMaterial({ ...OVER, uniforms: { ...this.#u, paint: { value: paint }, push: { value: push } }, vertexShader: stickerVertex, fragmentShader: stickerFragment }), order);
		this.#backing = [
			paper(74, new Vector4(0.42, 0.16, 0.5, 0.26), new Vector2(0.32, -0.42), 20),
			paper(74, new Vector4(1, 0.985, 0.995, 1), new Vector2(), 21),
			paper(42, new Vector4(1, 0.83, 0.915, 1), new Vector2(), 22),
		];
		const candy = { uniforms: this.#u, vertexShader: candyVertex, fragmentShader: candyFragment, toneMapped: false, transparent: true };
		this.#logo = [
			this.#mesh(logoBody(), new ShaderMaterial(candy), 23),
			this.#mesh(logoFaces(), new ShaderMaterial({ ...candy, vertexColors: true, defines: { FACES: 1 } }), 24),
		];
		this.#camera.position.z = VIEW_HEIGHT / 2 / Math.tan(Math.PI / 12);
		this.#camera.updateMatrixWorld();
	}

	#mesh(geometry: BufferGeometry, material: ShaderMaterial, order: number): Mesh<BufferGeometry, ShaderMaterial> {
		const mesh = new Mesh(geometry, material);
		mesh.frustumCulled = false;
		mesh.renderOrder = order;
		this.#meshes.push(mesh);
		this.#world.add(mesh);
		return mesh;
	}

	async prepare(): Promise<void> {
		// Small screens and slow cards get the drawings at a smaller size.
		const scale = this.#detail < 0.5 ? 0.6 : 1;
		const read = async (list: Readonly<Partial<Record<PoseId, string>>>): Promise<Map<PoseId, Texture>> =>
			new Map(await Promise.all((Object.entries(list) as [PoseId, string][]).map(async ([id, url]) => [id, await readDrawing(url, scale)] as const)));
		const [drawings, faces] = await Promise.all([read(DRAWINGS), read(FACES)]);
		const u = this.#u;
		this.#sheet = drawStickers(this.#detail < 0.5 ? 0.6 : this.#detail < 1 ? 1 : 1.35);
		this.#back = new Batch(this.#world, 560, 10, this.#sheet, u.stage, u.wide);
		this.#front = new Batch(this.#world, 120, 36, this.#sheet, u.stage, u.wide);
		this.#puppet = new Puppet(this.#world, drawings, faces, u.stage);
		const renderer = this.#renderer;
		for (const texture of [this.#sheet, ...drawings.values(), ...faces.values()]) renderer.initTexture(texture);
		// One small triangle for each version of her shader, only to have them all ready.
		const all = new Scene();
		for (const material of this.#puppet.materials) all.add(new Mesh(this.#meshes[0]!.geometry, material));
		await Promise.all([renderer.compileAsync(this.#world, this.#camera), renderer.compileAsync(all, this.#camera)]);
	}

	resize(width: number, height: number, pixelRatio: number): void {
		this.#renderer.setDrawingBufferSize(width, height, pixelRatio);
		this.#aspect = this.#camera.aspect = Math.max(0.05, width / Math.max(1, height));
		this.#camera.updateProjectionMatrix();
		this.#u.wide.value.set(this.#aspect, 1);
		this.#u.pixel.value = VIEW_HEIGHT / Math.max(1, height * pixelRatio);
	}

	#backdrop(t: number): void {
		const u = this.#u;
		u.now.value = t;
		const open = t >= C.jump && t < C.clear;
		u.night.value.set(open ? (t < C.wink ? 1 : 0) : t < C.jump ? smooth(t, 0.01, 0.12) : 0, 0.75 * smooth(t, C.ears, C.eyes + 0.2) + 0.7 * pulse(t, C.notice, 0.05, 0.3));
		u.taps.value.set(t - C.knock1, t - C.knock2);
		u.dread.value = t < C.dive ? easeOut(span(t, C.shock + 0.02, C.shock + 0.16)) : 0;
		u.opening.value.w = open ? 1 : 0;
		if (!open) return;
		let i = PICTURES.length - 1;
		while (i > 0 && t < PICTURES[i]!.at) i--;
		for (const [slot, n] of [[0, Math.max(0, i - 1)], [1, i]] as const) {
			const [top, low, ink] = this.#colors[n]!;
			u.top.value[slot]!.copy(top);
			u.low.value[slot]!.copy(low);
			u.ink.value[slot]!.copy(ink);
			u.effects.value[slot]!.fromArray(PICTURES[n]!.effects);
		}
		const { from, at, takes } = PICTURES[i]!;
		const cover = (VIEW_HEIGHT / 2) * Math.hypot(this.#aspect, 1) * 1.1 / u.stage.value.z + Math.hypot(from[0], from[1]) + 1.5;
		u.opening.value.set(from[0], from[1], cover * easeOut(span(t, at, at + takes), 2), 1);
		u.middle.value.set(i === 3 ? 5 : 0, i === 4 ? -6 : i === 3 ? 2.5 : i === 1 ? 2 : -0.8);
	}

	#artwork(t: number): void {
		const s = this.#state, u = this.#u;
		for (const mesh of this.#logo) {
			mesh.visible = s.visible;
			mesh.position.set(s.x, s.y, 0);
			mesh.rotation.set(s.nod, s.turn, s.roll);
			mesh.scale.set(s.scale / Math.sqrt(s.squash), s.scale * s.squash, s.scale);
		}
		for (const mesh of this.#backing) {
			mesh.visible = s.visible && s.backing > 0;
			mesh.position.set(s.x, s.y, -1.2);
			mesh.rotation.set(0, 0, s.roll);
			mesh.scale.set((s.scale * (0.9 + 0.1 * s.backing)) / Math.sqrt(s.squash), s.scale * s.squash * (0.9 + 0.1 * s.backing), 1);
		}
		u.candy.value = s.candy;
		u.light.value = t * 1.6;
		u.sweep.value = s.sweep;
		u.shine.value = s.shine;
		u.sticker.value = s.backing;
	}

	draw(seconds: number): void {
		const t = Math.min(C.end, seconds), u = this.#u;
		const [x, y, zoom] = cameraAt(t, this.#aspect);
		u.stage.value.set(x, y, zoom, VIEW_HEIGHT / 2);
		this.#backdrop(t);
		const logo = logoAt(this.#state, t, this.#aspect);
		const stance = stanceAt(this.#stance, t, this.#aspect, logo);
		this.#artwork(t);
		const heart = heartAt(u.love.value, t, this.#aspect);
		this.#hearts[0]!.visible = heart;
		this.#hearts[1]!.visible = heart && u.love.value.w > 0;
		this.#puppet?.draw(stance, this.#aspect, stance.front ? 30 : 15);
		if (this.#back && this.#front) {
			this.#back.start();
			this.#show.back(this.#back, t, this.#aspect, logo);
			this.#back.finish();
			this.#front.start();
			this.#show.front(this.#front, t, this.#aspect, logo, stance);
			this.#front.finish();
		}
		this.#renderer.render(this.#world, this.#camera);
	}

	dispose(): void {
		for (const geometry of new Set(this.#meshes.map((m) => m.geometry))) geometry.dispose();
		for (const mesh of this.#meshes) mesh.material.dispose();
		this.#puppet?.dispose();
		this.#back?.dispose();
		this.#front?.dispose();
		this.#sheet?.dispose();
		this.#renderer.dispose();
	}
}
