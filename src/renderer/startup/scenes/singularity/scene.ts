import {
	AdditiveBlending, BufferAttribute, BufferGeometry, Color, HalfFloatType, LinearMipmapLinearFilter, Mesh, PerspectiveCamera,
	Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer, WebGLRenderTarget, type InstancedBufferGeometry,
} from "three";
import { logoBody, logoFaces } from "../../logo.ts";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { mix, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import {
	arrival, cameraAt, cameraZ, discTurn, FINAL_Z, finishAt, flowAt, horizonAt, logoTurn, particlesAt,
	SHUTTER, surfaceAt, VIEW_HEIGHT, waveAt, wavePower, zoomAt,
} from "./motion.ts";
import { bloomFragment, outputFragment, screenVertex } from "./optics.ts";
import { escapeCount, particleGeometry } from "./particles.ts";
import { dustFragment, dustVertex, logoFragment, logoVertex } from "./shaders.ts";

const DARK = new Color(0x060206).convertLinearToSRGB();
const BLOOM_SCALE = 4;
const BLOOM_GAIN = 0.7;

export class SingularityScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.1, 200);
	readonly #world = new Scene();
	readonly #blur = new Scene();
	readonly #output = new Scene();
	readonly #target: WebGLRenderTarget;
	readonly #bloom: WebGLRenderTarget | null;
	readonly #theme: Color;
	readonly #detail: number;
	readonly #meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
	readonly #faces: Mesh;
	readonly #body: Mesh;
	#dust: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null;
	#count = 0;
	readonly #u = {
		now: { value: 0 }, prior: { value: 0 }, finish: { value: 0 }, backdrop: { value: new Color() },
		flow: { value: new Vector4() }, priorFlow: { value: new Vector4() },
		disc: { value: new Vector4() }, priorDisc: { value: new Vector4() },
		pose: { value: new Vector4() }, priorPose: { value: new Vector4() },
		eyeZ: { value: 0 }, priorZ: { value: 0 }, priorZoomRatio: { value: 1 },
		density: { value: 1 }, ember: { value: 0 }, looseLight: { value: 0 },
		horizon: { value: 0 }, wave: { value: 0 }, refraction: { value: 0 },
		resolution: { value: new Vector2() }, viewSize: { value: new Vector2() }, pixelSize: { value: 0 },
		bloomStep: { value: new Vector2() }, bloomGain: { value: 0 },
		sweep: { value: 0 }, sheen: { value: 0 },
	};

	constructor({ canvas, quality, background }: SceneOptions) {
		this.#renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
		this.#detail = quality.detail;
		this.#theme = new Color(background).convertLinearToSRGB();
		this.#world.background = this.#u.backdrop.value;
		this.#target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: quality.samples, resolveDepthBuffer: false });
		this.#bloom = quality.bloom ? new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter }) : null;
		this.#body = this.#artwork(logoBody(), false);
		this.#faces = this.#artwork(logoFaces(), true);

		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const screen = { vertexShader: screenVertex, depthTest: false, depthWrite: false, toneMapped: false };
		const picture = { value: this.#target.texture };
		if (this.#bloom) {
			this.#mesh(this.#blur, triangle, new ShaderMaterial({
				...screen, fragmentShader: bloomFragment, uniforms: { picture, bloomStep: this.#u.bloomStep },
			}));
		}
		this.#mesh(this.#output, triangle, new ShaderMaterial({
			...screen, fragmentShader: outputFragment, defines: this.#bloom ? { BLOOM: 1 } : {},
			uniforms: { ...this.#u, picture, bloomMap: { value: this.#bloom?.texture ?? null } },
		}));
	}

	#mesh<G extends BufferGeometry>(scene: Scene, geometry: G, material: ShaderMaterial): Mesh<G, ShaderMaterial> {
		const mesh = new Mesh(geometry, material);
		mesh.frustumCulled = false;
		this.#meshes.push(mesh);
		scene.add(mesh);
		return mesh;
	}

	#artwork(geometry: BufferGeometry, faces: boolean): Mesh {
		const p = geometry.getAttribute("position"), piece = geometry.getAttribute("piece");
		// Arrival is affine within a piece. Raster interpolation reconstructs
		// the same clock used for the barycentric particles.
		const stamps = new Float32Array(p.count);
		for (let i = 0; i < p.count; i++) stamps[i] = arrival(piece.getX(i), p.getX(i), p.getY(i));
		geometry.setAttribute("landing", new BufferAttribute(stamps, 1));
		return this.#mesh(this.#world, geometry, new ShaderMaterial({
			vertexShader: logoVertex, fragmentShader: logoFragment, uniforms: this.#u,
			vertexColors: faces, defines: faces ? { FACES: 1 } : {}, toneMapped: false,
		}));
	}

	async prepare(): Promise<void> {
		if (!this.#dust) {
			const geometry = particleGeometry(this.#faces.geometry, this.#detail);
			this.#count = geometry.instanceCount;
			this.#dust = this.#mesh(this.#world, geometry, new ShaderMaterial({
				uniforms: this.#u, vertexShader: dustVertex, fragmentShader: dustFragment,
				transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
			}));
		}
		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		const world = renderer.compileAsync(this.#world, this.#camera);
		if (this.#bloom) renderer.setRenderTarget(this.#bloom);
		const blur = this.#bloom ? renderer.compileAsync(this.#blur, this.#camera) : null;
		renderer.setRenderTarget(null);
		await Promise.all([world, blur, renderer.compileAsync(this.#output, this.#camera)]);
	}

	resize(width: number, height: number, pixelRatio: number): void {
		this.#renderer.setDrawingBufferSize(width, height, pixelRatio);
		const w = Math.max(1, Math.floor(width * pixelRatio)), h = Math.max(1, Math.floor(height * pixelRatio));
		this.#u.resolution.value.set(w, h);
		this.#camera.aspect = w / h;
		this.#camera.updateProjectionMatrix();
		this.#target.setSize(w, h);
		if (this.#bloom) {
			this.#bloom.setSize(Math.ceil(w / BLOOM_SCALE), Math.ceil(h / BLOOM_SCALE));
			this.#u.bloomStep.value.set(1 / this.#bloom.width, 1 / this.#bloom.height);
		}
	}

	#position(t: number): void {
		const camera = this.#camera, u = this.#u;
		cameraAt(camera, t);
		const prior = t - SHUTTER;
		u.now.value = t;
		u.prior.value = prior;
		u.eyeZ.value = camera.position.z;
		u.priorZ.value = cameraZ(prior);
		u.priorZoomRatio.value = zoomAt(camera.aspect, prior) / camera.zoom;
		const height = VIEW_HEIGHT * camera.position.z / (FINAL_Z * camera.zoom);
		u.viewSize.value.set(height * camera.aspect, height);
		u.pixelSize.value = height / u.resolution.value.y;
		u.density.value = camera.zoom / Math.sqrt(this.#detail);
		flowAt(u.flow.value, t);
		flowAt(u.priorFlow.value, prior);
		discTurn(u.disc.value, t);
		discTurn(u.priorDisc.value, prior);
		logoTurn(u.pose.value, t);
		logoTurn(u.priorPose.value, prior);
		this.#faces.visible = this.#body.visible = surfaceAt(t);
		if (this.#dust) {
			this.#dust.visible = particlesAt(t);
			const still = t >= C.point && t <= C.burst;
			this.#dust.geometry.instanceCount = still ? 1 : t >= C.solid ? escapeCount(this.#detail) : this.#count;
		}
	}

	#light(t: number): void {
		const u = this.#u;
		const finish = u.finish.value = finishAt(t);
		u.backdrop.value.copy(this.#theme).lerp(DARK, finish).convertSRGBToLinear();
		u.horizon.value = horizonAt(t);
		u.wave.value = waveAt(t);
		u.refraction.value = wavePower(t);
		u.ember.value = 1 - smooth(t, C.point, C.burst);
		u.looseLight.value = 1 - smooth(t, 3.39, C.clear);
		u.sheen.value = smooth(t, C.sheenFrom, 3.75) * (1 - smooth(t, 4.07, C.sheenTo));
		u.sweep.value = mix(-6.1, 6.1, span(t, C.sheenFrom, C.sheenTo));
		u.bloomGain.value = BLOOM_GAIN * smooth(t, 0.29, 0.58) * (1 - 0.82 * smooth(t, 3.26, 3.46)) * (1 - smooth(t, 3.85, 4.21));
	}

	draw(seconds: number): void {
		const t = Math.min(C.end, seconds);
		this.#position(t);
		this.#light(t);
		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		renderer.render(this.#world, this.#camera);
		if (this.#bloom && this.#u.bloomGain.value > 0) {
			renderer.setRenderTarget(this.#bloom);
			renderer.render(this.#blur, this.#camera);
		}
		renderer.setRenderTarget(null);
		renderer.render(this.#output, this.#camera);
	}

	dispose(): void {
		// The two screen passes share one triangle.
		const geometry = new Set<BufferGeometry>();
		for (const mesh of this.#meshes) {
			geometry.add(mesh.geometry);
			mesh.material.dispose();
		}
		for (const g of geometry) g.dispose();
		this.#target.dispose();
		this.#bloom?.dispose();
		this.#renderer.dispose();
	}
}
