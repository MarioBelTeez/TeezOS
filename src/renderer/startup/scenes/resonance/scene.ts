import {
	AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, HalfFloatType, LinearMipmapLinearFilter,
	Matrix4, Mesh, PerspectiveCamera, Scene, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
	type ShaderMaterialParameters,
} from "three";
import { LOGO_PIECES } from "../../logo.ts";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { mix, pulse, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { companionAt, companions, departure, glassGeometry } from "./geometry.ts";
import { glassFragment, glassVertex } from "./glass.ts";
import { cameraAt, finishAt, groupOf, pieceAt, pivots, sources, stageAt, WAVE_SPEED } from "./motion.ts";
import { bloomFragment, copyFragment, outputFragment, screenVertex } from "./optics.ts";
import { fieldFragment, fieldVertex, lightFragment, lightGeometry, lightVertex } from "./world.ts";

const MIDNIGHT = new Color(0x050a24).convertLinearToSRGB();
const ROUGHNESS = [0.32, 0.45, 0, 0.62, 0.22, 0.38, 0.48, 0, 0.54, 0.31];
const BLOOM_SCALE = 4;
const OPEN_OVERSHOOT = 0.041;
const RING_LIFE = 0.91;
const GLINT_LIMIT = 8;
const COUNT = LOGO_PIECES + companions.length;
const anchors = [2, 0, 1, 5] as const;
const mipTarget = (depthBuffer: boolean) => new WebGLRenderTarget(1, 1, {
	type: HalfFloatType, depthBuffer, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
});

export class ResonanceScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.1, 180);
	readonly #theme: Color;
	readonly #scale: number;
	readonly #picture: WebGLRenderTarget;
	readonly #mirror: WebGLRenderTarget | null;
	readonly #rear = mipTarget(false);
	readonly #field = mipTarget(false);
	readonly #bloom: WebGLRenderTarget | null;
	readonly #reflection = new Scene();
	readonly #backs = new Scene();
	readonly #room = new Scene();
	readonly #crystal = new Scene();
	readonly #blur = new Scene();
	readonly #output = new Scene();
	readonly #meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
	readonly #copy: Mesh;
	readonly #glass = glassGeometry();
	readonly #centre = new Vector3();
	readonly #u = {
		now: { value: 0 }, finish: { value: 0 }, backdrop: { value: new Color() },
		resolution: { value: new Vector2() }, bloomStep: { value: new Vector2() },
		cameraWorld: { value: this.#camera.matrixWorld }, inverseProjection: { value: this.#camera.projectionMatrixInverse },
		pose: { value: Array.from({ length: COUNT }, () => new Matrix4()) },
		state: { value: Array.from({ length: COUNT }, () => new Vector4()) },
		rings: { value: Array.from({ length: 5 }, () => new Vector4()) },
		links: { value: Array.from({ length: 5 }, () => new Vector4()) },
		pools: { value: Array.from({ length: 3 }, () => new Vector4()) },
		chord: { value: 0 }, joined: { value: 0 }, polish: { value: 0 }, sweep: { value: 0 }, pass: { value: 0 },
		environment: { value: 0 }, bloom: { value: 0 }, aperture: { value: 0 },
		wash: { value: 0 }, ignition: { value: 0 }, extendLine: { value: 0 }, tube: { value: 0 },
	};

	constructor({ canvas, quality, background }: SceneOptions) {
		this.#renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
		this.#theme = new Color(background).convertLinearToSRGB();
		this.#scale = quality.tier === "high" ? 1 : 0.75;
		this.#mirror = quality.tier === "low" ? null : mipTarget(true);
		this.#picture = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: quality.samples, resolveDepthBuffer: false });
		this.#bloom = quality.bloom ? mipTarget(false) : null;

		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const screen = { vertexShader: screenVertex, depthTest: false, depthWrite: false };
		const field = { value: this.#field.texture }, picture = { value: this.#picture.texture };
		const glass = { vertexShader: glassVertex, fragmentShader: glassFragment, uniforms: this.#u };
		const additive = { blending: AdditiveBlending, transparent: true, depthTest: false, depthWrite: false };
		if (this.#mirror) this.#mesh(this.#reflection, this.#glass.geometry, { ...glass, side: BackSide, defines: { MIRROR: 1 } });
		this.#mesh(this.#backs, this.#glass.geometry, { ...glass, ...additive, side: BackSide, defines: { REAR: 1 } });
		this.#mesh(this.#room, triangle, {
			...screen, vertexShader: fieldVertex, fragmentShader: fieldFragment, defines: this.#mirror ? { MIRROR: 1 } : {},
			uniforms: { ...this.#u, mirrorMap: { value: this.#mirror?.texture ?? null } },
		});
		this.#mesh(this.#room, lightGeometry(), { ...additive, vertexShader: lightVertex, fragmentShader: lightFragment, uniforms: this.#u });
		this.#copy = this.#mesh(this.#crystal, triangle, { ...screen, fragmentShader: copyFragment, uniforms: { field } });
		this.#copy.renderOrder = -1;
		this.#mesh(this.#crystal, this.#glass.geometry, { ...glass, uniforms: { ...this.#u, field, rear: { value: this.#rear.texture } } });
		if (this.#bloom) this.#mesh(this.#blur, triangle, {
			...screen, fragmentShader: bloomFragment, uniforms: { picture, bloomStep: this.#u.bloomStep },
		});
		this.#mesh(this.#output, triangle, {
			...screen, fragmentShader: outputFragment, defines: this.#bloom ? { BLOOM: 1 } : {},
			uniforms: { ...this.#u, picture, bloomMap: { value: this.#bloom?.texture ?? null } },
		});
	}

	#mesh(scene: Scene, geometry: BufferGeometry, parameters: ShaderMaterialParameters): Mesh {
		const mesh = new Mesh(geometry, new ShaderMaterial({ ...parameters, toneMapped: false }));
		mesh.frustumCulled = false;
		this.#meshes.push(mesh);
		scene.add(mesh);
		return mesh;
	}

	async prepare(): Promise<void> {
		const renderer = this.#renderer;
		const compile = (scene: Scene, target: WebGLRenderTarget | null) => {
			renderer.setRenderTarget(target);
			return renderer.compileAsync(scene, this.#camera);
		};
		await Promise.all([
			this.#mirror && compile(this.#reflection, this.#mirror), compile(this.#backs, this.#rear),
			compile(this.#room, this.#field), compile(this.#crystal, this.#picture),
			this.#bloom && compile(this.#blur, this.#bloom), compile(this.#output, null),
		]);
	}

	resize(width: number, height: number, pixelRatio: number): void {
		this.#renderer.setDrawingBufferSize(width, height, pixelRatio);
		const w = Math.max(1, Math.floor(width * pixelRatio)), h = Math.max(1, Math.floor(height * pixelRatio));
		this.#u.resolution.value.set(w, h);
		this.#camera.aspect = w / h;
		this.#camera.updateProjectionMatrix();
		this.#picture.setSize(w, h);
		this.#field.setSize(Math.ceil(w * this.#scale), Math.ceil(h * this.#scale));
		this.#mirror?.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
		this.#rear.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
		if (this.#bloom) {
			this.#bloom.setSize(Math.ceil(w / BLOOM_SCALE), Math.ceil(h / BLOOM_SCALE));
			this.#u.bloomStep.value.set(1 / this.#bloom.width, 1 / this.#bloom.height);
		}
	}

	#arrange(t: number): void {
		const u = this.#u;
		cameraAt(this.#camera, t);
		u.chord.value = 0;
		u.joined.value = smooth(t, 3.15, C.lock);
		u.sweep.value = mix(-GLINT_LIMIT, GLINT_LIMIT, span(t, C.glintFrom, C.glintTo));
		u.pass.value = mix(-9, 11, smooth(t, 3.3, 4.35));
		u.polish.value = smooth(t, C.glintFrom + 0.23, C.clear);
		u.environment.value = 1 - smooth(t, C.memory, 4.6);
		for (let i = 0; i < LOGO_PIECES; i++) {
			const m = u.pose.value[i]!;
			pieceAt(m, i, t);
			const note = C.tones[groupOf(i)]!;
			u.state.value[i]!.set(ROUGHNESS[i]!, 1, smooth(t, note, note + 0.19), pulse(t, note, 0.06, 0.17));
			if (i < 3) {
				const c = this.#centre.copy(pivots[i]!).applyMatrix4(m);
				const angle = Math.atan2(m.elements[8], m.elements[10]) + 0.42 * (i - 1);
				u.pools.value[i]!.set(c.x, c.z, Math.cos(angle), Math.sin(angle));
			}
		}
		for (let i = 0; i < companions.length; i++) {
			const id = LOGO_PIECES + i;
			companionAt(u.pose.value[id]!, i, t);
			u.state.value[id]!.set(companions[i]![9], 1 - smooth(departure(i, t), 0.14, 1), 0, 0);
		}
		for (let j = 0; j < 5; j++) {
			const age = t - (C.tones[j] ?? C.lock);
			const source = sources[j];
			const strength = smooth(age, 0, 0.055) * (1 - smooth(age, 0.23, RING_LIFE));
			u.rings.value[j]!.set(source?.x ?? 0, source?.z ?? 0, Math.max(0, age) * WAVE_SPEED, strength * (j === 4 ? 0.68 : 1));
			if (j < 4) u.chord.value += 0.25 * smooth(age, 0, 0.18);
			// First light enters the T from high outside the room.
			const i = anchors[j - 1];
			const c = this.#centre;
			if (i === undefined) c.set(-18.5, 9.6, -8);
			else {
				c.copy(pivots[i]!);
				if (i === 0) c.x = -3.67;
				if (i === 1) c.x = 3.52;
				if (i === 2) c.y = 0.96;
				c.applyMatrix4(u.pose.value[i]!);
			}
			u.links.value[j]!.set(c.x, c.y, c.z, smooth(age, 0, 0.105) * (1 - smooth(t, 3.01, 3.49)));
		}
	}

	#render(scene: Scene, target: WebGLRenderTarget | null): void {
		this.#renderer.setRenderTarget(target);
		this.#renderer.render(scene, this.#camera);
	}

	draw(seconds: number): void {
		const t = Math.min(C.end, seconds), stage = stageAt(t);
		const u = this.#u, renderer = this.#renderer;
		u.now.value = t;
		u.finish.value = finishAt(t);
		const background = u.backdrop.value.copy(this.#theme);
		if (stage === "blank") {
			renderer.setRenderTarget(null);
			renderer.setClearColor(background.multiplyScalar(1 - u.finish.value).convertSRGBToLinear(), 1);
			renderer.clear();
			return;
		}
		background.lerp(MIDNIGHT, u.finish.value).convertSRGBToLinear();
		renderer.setClearColor(0, 0);
		const open = smooth(t, C.open, 0.565);
		u.aperture.value = open + OPEN_OVERSHOOT * open * (1 - smooth(t, 0.527, C.world));
		u.tube.value = 1 - smooth(t, 1.12, C.tones[0]);
		u.ignition.value = smooth(t, C.power, C.power + 0.035) * (1 - smooth(t, C.open, C.open + 0.08));
		u.extendLine.value = smooth(t, C.line, C.open - 0.025);
		u.wash.value = 1 - smooth(t, C.open, C.world);
		u.bloom.value = smooth(t, C.open, C.world) * (1 - smooth(t, C.memory, C.glintTo));
		if (stage !== "phosphor") {
			this.#arrange(t);
			const room = stage === "world";
			this.#glass.geometry.setDrawRange(0, t < 4.4 ? Infinity : this.#glass.artworkCount);
			this.#copy.visible = room;
			this.#crystal.background = room ? null : background;
			if (room) {
				if (this.#mirror && u.environment.value > 0) this.#render(this.#reflection, this.#mirror);
				this.#render(this.#backs, this.#rear);
				this.#render(this.#room, this.#field);
			}
			this.#render(this.#crystal, this.#picture);
			if (this.#bloom && u.bloom.value > 0) this.#render(this.#blur, this.#bloom);
		}
		this.#render(this.#output, null);
	}

	dispose(): void {
		const geometries = new Set<BufferGeometry>();
		for (const mesh of this.#meshes) {
			geometries.add(mesh.geometry);
			mesh.material.dispose();
		}
		for (const geometry of geometries) geometry.dispose();
		this.#mirror?.dispose();
		this.#rear.dispose();
		this.#field.dispose();
		this.#picture.dispose();
		this.#bloom?.dispose();
		this.#renderer.dispose();
	}
}
