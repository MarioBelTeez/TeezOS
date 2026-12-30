import {
	BufferAttribute, BufferGeometry, Color, HalfFloatType, LinearMipmapLinearFilter, Mesh, PerspectiveCamera,
	Scene, Vector2, WebGLRenderer, WebGLRenderTarget,
} from "three";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { buildMacros, macroAt } from "./macros.ts";
import { cameraAt, FINAL_Z, finishAt, shotAt, VIEW_HEIGHT } from "./motion.ts";
import { BLOOM_SCALE, bloomFragment, outputFragment, screenVertex } from "./optics.ts";
import { mesh, uniforms } from "./studio.ts";
import { buildTitanium, titaniumAt } from "./titanium.ts";
import { buildTrack, trackAt } from "./track.ts";
import { buildTunnel, tunnelAt } from "./tunnel.ts";

const RETURN = C.click - 0.36;

export class OverdriveScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.05, 180);
	readonly #u = uniforms();
	readonly #theme: Color;
	readonly #blank = new Scene();
	readonly #macros = buildMacros(this.#u);
	readonly #tunnel = buildTunnel(this.#u);
	readonly #track: ReturnType<typeof buildTrack>;
	readonly #metal = buildTitanium(this.#u);
	readonly #shots: Scene[];
	readonly #target: WebGLRenderTarget;
	readonly #bloom: WebGLRenderTarget | null;
	readonly #step = new Vector2();
	readonly #blur = new Scene();
	readonly #output = new Scene();

	constructor({ canvas, quality, background }: SceneOptions) {
		this.#renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
		this.#theme = new Color(background).convertLinearToSRGB();
		this.#track = buildTrack(this.#u, quality.tier);
		this.#shots = [this.#blank, ...this.#macros, this.#tunnel.scene, this.#track.scene, this.#metal.scene];
		for (const shot of this.#shots) shot.background = this.#u.backdrop.value;

		this.#target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: quality.samples, resolveDepthBuffer: false });
		this.#bloom = quality.bloom ? new WebGLRenderTarget(1, 1, {
			type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
		}) : null;
		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const screen = { depthTest: false, depthWrite: false };
		const picture = { value: this.#target.texture }, bloomStep = { value: this.#step };
		if (this.#bloom) mesh(this.#blur, triangle, this.#u, screenVertex, bloomFragment, { ...screen, uniforms: { picture, bloomStep } });
		mesh(this.#output, triangle, this.#u, screenVertex, outputFragment, {
			...screen, defines: this.#bloom ? { BLOOM: 1 } : {},
			uniforms: { ...this.#u, picture, bloomStep, bloomMap: { value: this.#bloom?.texture ?? null } },
		});
	}

	async prepare(): Promise<void> {
		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		const jobs = this.#shots.filter((shot) => shot !== this.#track.scene).map((shot) => renderer.compileAsync(shot, this.#camera));
		// The track takes the longest and comes on seconds later: the driver finishes it while the opening plays.
		renderer.compile(this.#track.scene, this.#camera);
		if (this.#bloom) {
			renderer.setRenderTarget(this.#bloom);
			jobs.push(renderer.compileAsync(this.#blur, this.#camera));
		}
		renderer.setRenderTarget(null);
		jobs.push(renderer.compileAsync(this.#output, this.#camera));
		await Promise.all(jobs);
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
			this.#step.set(1 / this.#bloom.width, 1 / this.#bloom.height);
		}
	}

	#compose(t: number): Scene {
		const u = this.#u, camera = this.#camera;
		cameraAt(camera, t);
		const h = VIEW_HEIGHT * (t >= C.track ? camera.position.z : camera.position.length()) / (FINAL_Z * camera.zoom);
		u.viewSize.value.set(h * camera.aspect, h);
		u.now.value = t;
		u.finish.value = finishAt(t);
		u.macro.value = -2;
		const theme = 1 - span(t, 0, 0.09) + smooth(t, RETURN, C.clear);
		u.backdrop.value.copy(this.#theme).multiplyScalar(theme).convertSRGBToLinear();

		const shot = shotAt(t);
		switch (shot) {
			case "blank": return this.#blank;
			case "ignition":
			case "carbon":
			case "turbine":
			case "gears":
			case "exhaust": return this.#macros[macroAt(u, t)]!;
			case "grid":
			case "run":
				this.#tunnel.bridge.visible = tunnelAt(u, t);
				return this.#tunnel.scene;
			case "track":
				trackAt(u, t, camera.position);
				this.#track.rest.visible = t >= C.traceFrom && t < C.silence;
				return this.#track.scene;
			case "metal":
			case "art":
				this.#metal.floor.visible = shot === "metal";
				this.#metal.dust.visible = shot === "metal" && t < C.impact + 0.52;
				titaniumAt(u, t);
				return this.#metal.scene;
		}
	}

	draw(seconds: number): void {
		const t = Math.min(C.end, Math.max(0, seconds));
		const scene = this.#compose(t), renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		renderer.render(scene, this.#camera);
		if (this.#bloom && t >= C.ignition && t < C.click) {
			renderer.setRenderTarget(this.#bloom);
			renderer.render(this.#blur, this.#camera);
		}
		renderer.setRenderTarget(null);
		renderer.render(this.#output, this.#camera);
	}

	dispose(): void {
		const geometries = new Set<BufferGeometry>();
		for (const scene of [...this.#shots, this.#blur, this.#output]) {
			for (const object of scene.children) {
				if (!(object instanceof Mesh)) continue;
				geometries.add(object.geometry);
				object.material.dispose();
			}
		}
		for (const g of geometries) g.dispose();
		this.#u.field.value.dispose();
		this.#target.dispose();
		this.#bloom?.dispose();
		this.#renderer.dispose();
	}
}
