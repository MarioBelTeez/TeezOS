import {
	BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, PerspectiveCamera, Scene, ShaderMaterial,
	Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, type ShaderMaterialParameters,
} from "three";
import { LOGO_PIECES, logoBody, logoFaces } from "../../logo.ts";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { easeOut, mix, seededRandom, settle, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { backgroundMix, CAMERA_Z, cameraAt, compression, finishAt, headAt, opening, RADIUS, TRACE_END, VIEW_HEIGHT } from "./path.ts";
import { fitSweep, Ribbon } from "./ribbon.ts";
import * as shader from "./shaders.ts";

const FLOOR_Y = -5.38;
const SPARK_RADIUS = 0.105;
const REFRACTION = 0.108;
const RIPPLE_SPEED = 29;
const BLOOM_GAIN = 1;
const BLOOM_SCALE = 8;
/** Half the least width of a band seen edge on, in pixels: enough to be drawn smooth without multisampling. */
const THINNEST = 1.7;
/** The point's glow grows less than its distance shrinks, or it would fill the screen as it passes. */
const SPARK_GROWTH = 2;
const MOTES = 30;
const PIXEL_START = 2.725;
const PIXEL_DELAY = 0.035;
const PIXEL_ORDER = [7, 4, 8, 5, 3, 6, 9];
// Centres in artwork units. Pixel indices follow the source geometry, not flight order.
const CENTRES = [[2.71, 3.92], [1.91, 3.14], [2.71, 3.14], [3.515, 3.14], [2.71, 2.32], [3.495, 1.525], [4.155, 4.285]] as const;

function motes(detail: number): BufferGeometry {
	const random = seededRandom(0x7465657a);
	const count = Math.round(MOTES * detail);
	const position = new BufferAttribute(new Float32Array(count * 12), 3);
	const seed = new BufferAttribute(new Float32Array(count * 16), 4);
	const uv = new BufferAttribute(new Float32Array(count * 8), 2);
	const indices: number[] = [];
	for (let i = 0; i < count * 4; i += 4) {
		const angle = random() * 2 * Math.PI;
		const radius = 4.3 + 5.7 * random();
		const x = radius * Math.cos(angle);
		const y = Math.max(-5, radius * Math.sin(angle) * 0.82);
		const z = random() * 13 - 7;
		const a = random(), b = random(), c = random(), delay = random();
		for (let j = 0; j < 4; j++) {
			position.setXYZ(i + j, x, y, z);
			seed.setXYZW(i + j, a, b, c, delay);
			uv.setXY(i + j, j % 2 ? 1 : -1, j < 2 ? -1 : 1);
		}
		indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
	}
	const g = new BufferGeometry();
	g.setAttribute("position", position);
	g.setAttribute("seed", seed);
	g.setAttribute("uv", uv);
	g.setIndex(indices);
	return g;
}

function uniforms() {
	return {
		time: { value: 0 }, releaseAt: { value: C.release }, floorY: { value: FLOOR_Y },
		extent: { value: new Vector2() }, origin: { value: new Vector2() }, backdrop: { value: new Color() },
		spark: { value: new Vector3() }, lightMix: { value: 0 }, dusk: { value: 0 }, wake: { value: 0 },
		glass: { value: 0 }, radius: { value: RADIUS }, refraction: { value: REFRACTION },
		charge: { value: 0 }, swell: { value: 0 }, ring: { value: 0 }, wave: { value: 0 },
		trace: { value: 0 }, divideAt: { value: 0 }, open: { value: 0 }, turn: { value: 0 },
		pose: { value: Array.from({ length: LOGO_PIECES }, () => new Vector4()) },
		polish: { value: 0 }, sheen: { value: 0 }, sweep: { value: 0 }, reveal: { value: 0 }, shadow: { value: 0 },
		thinnest: { value: 0 },
		bloomStep: { value: new Vector2() }, bloomGain: { value: 0 },
	};
}

export class GenesisScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.1, 200);
	readonly #room = new Scene();
	readonly #blur = new Scene();
	readonly #output = new Scene();
	readonly #target: WebGLRenderTarget;
	readonly #bloom: WebGLRenderTarget | null;
	readonly #geometries = new Set<BufferGeometry>();
	readonly #materials = new Set<ShaderMaterial>();
	readonly #u = uniforms();
	readonly #finish = finishAt(0);
	readonly #ribbon: Ribbon;
	readonly #back: Mesh;
	readonly #front: Mesh;
	readonly #reflection: Mesh;
	readonly #body: Mesh;
	readonly #faces: Mesh;
	readonly #motes: Mesh;

	constructor({ canvas, quality, background }: SceneOptions) {
		this.#renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
		this.#target = new WebGLRenderTarget(1, 1, { samples: quality.samples, resolveDepthBuffer: false });
		this.#bloom = quality.bloom ? new WebGLRenderTarget(1, 1, { depthBuffer: false }) : null;
		this.#u.backdrop.value.set(background).convertLinearToSRGB();
		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const screen = { vertexShader: shader.screenVertex, depthTest: false, depthWrite: false };
		this.#mesh(this.#room, triangle, { ...screen, fragmentShader: shader.roomFragment }, -1);

		const logo = { vertexShader: shader.logoVertex, fragmentShader: shader.logoFragment };
		this.#body = this.#mesh(this.#room, logoBody(), logo, 0);
		this.#faces = this.#mesh(this.#room, logoFaces(), { ...logo, vertexColors: true }, 1);
		const translucent = { transparent: true, premultipliedAlpha: true, depthWrite: false, depthTest: false };
		const strip = {
			...translucent, side: DoubleSide, forceSinglePass: true,
			vertexShader: shader.stripVertex, fragmentShader: shader.stripFragment,
		} as const;
		const g = new Ribbon(quality.detail);
		this.#ribbon = g;
		this.#reflection = this.#mesh(this.#room, g, { ...strip, defines: { MIRROR: 1 } }, 3);
		this.#back = this.#mesh(this.#room, g, strip, 4);
		this.#motes = this.#mesh(this.#room, motes(quality.detail), {
			...translucent, depthTest: true, vertexShader: shader.moteVertex, fragmentShader: shader.moteFragment,
		}, 5);

		const picture = { value: this.#target.texture };
		if (this.#bloom) {
			this.#mesh(this.#blur, triangle, {
				...screen, fragmentShader: shader.bloomFragment, uniforms: { ...this.#u, picture },
			}, 0);
		}
		this.#mesh(this.#output, triangle, {
			...screen, fragmentShader: shader.compositeFragment, defines: this.#bloom ? { BLOOM: 1 } : {},
			uniforms: { ...this.#u, picture, bloomMap: { value: this.#bloom?.texture ?? null } },
		}, 0);
		this.#front = this.#mesh(this.#output, g, { ...strip, defines: { FRONT_ARC: 1 } }, 1);
	}

	#mesh(scene: Scene, geometry: BufferGeometry, params: ShaderMaterialParameters, order: number): Mesh {
		const material = new ShaderMaterial({ uniforms: this.#u, toneMapped: false, ...params });
		this.#geometries.add(geometry);
		this.#materials.add(material);
		const mesh = new Mesh(geometry, material);
		mesh.frustumCulled = false;
		mesh.renderOrder = order;
		scene.add(mesh);
		return mesh;
	}

	async prepare(): Promise<void> {
		// Three keys programs by output colour space. Compile each with its actual destination.
		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		const room = renderer.compileAsync(this.#room, this.#camera);
		const bloom = this.#bloom ? renderer.compileAsync(this.#blur, this.#camera) : null;
		if (this.#bloom) renderer.initRenderTarget(this.#bloom);
		renderer.setRenderTarget(null);
		await Promise.all([room, bloom, renderer.compileAsync(this.#output, this.#camera)]);
	}

	resize(width: number, height: number, pixelRatio: number): void {
		this.#renderer.setDrawingBufferSize(width, height, pixelRatio);
		const w = Math.max(1, Math.floor(width * pixelRatio));
		const h = Math.max(1, Math.floor(height * pixelRatio));
		this.#target.setSize(w, h);
		if (this.#bloom) {
			this.#bloom.setSize(Math.ceil(w / BLOOM_SCALE), Math.ceil(h / BLOOM_SCALE));
			this.#u.bloomStep.value.set(1 / this.#bloom.width, 1 / this.#bloom.height);
		}
		const camera = this.#camera;
		camera.aspect = w / h;
		camera.zoom = Math.min(1, camera.aspect / 0.54);
		camera.updateProjectionMatrix();
		this.#u.extent.value.set(VIEW_HEIGHT * camera.aspect / camera.zoom, VIEW_HEIGHT / camera.zoom);
		this.#u.thinnest.value = (THINNEST * this.#u.extent.value.y) / h;
	}

	#assemble(t: number): void {
		const u = this.#u;
		const pose = u.pose.value;
		const frame = u.open.value;
		pose[0]!.set(0, 0, 0, frame);
		pose[1]!.copy(pose[0]!);
		u.reveal.value = mix(-0.1, 1.3, smooth(t, 2.72, 2.95));
		const lift = easeOut(span(t, 2.61, 2.95), 2.4);
		pose[2]!.set(0, 0, mix(-5.4, 0, lift) + 0.68 * (lift - smooth(t, 2.96, 3.26)), lift);
		for (let i = 0; i < PIXEL_ORDER.length; i++) {
			const id = PIXEL_ORDER[i]!;
			const centre = CENTRES[id - 3]!;
			const at = PIXEL_START + PIXEL_DELAY * i;
			const left = settle(t, at, 5.9, 0.73) * (1 - smooth(t, 3.18, 3.3));
			const size = smooth(t, at, at + 0.125);
			pose[id]!.set(centre[0] * (1 - size - left), centre[1] * (1 - size - left), 3.4 * left, size);
		}
	}

	draw(seconds: number): void {
		const t = Math.min(seconds, C.end);
		const camera = this.#camera;
		const u = this.#u;
		cameraAt(camera, t);
		camera.updateMatrixWorld();
		const cos = Math.cos(camera.rotation.z), sin = Math.sin(camera.rotation.z);
		const cx = camera.position.x, cy = camera.position.y;
		u.origin.value.set(-cx * cos - cy * sin, cx * sin - cy * cos);
		const spark = fitSweep(headAt(u.spark.value, t), camera, t);
		const scale = CAMERA_Z / (CAMERA_Z - spark.z);
		const x = (spark.x - cx) * scale, y = (spark.y - cy) * scale;
		spark.set(x * cos + y * sin - u.origin.value.x, y * cos - x * sin - u.origin.value.y, SPARK_RADIUS * Math.min(scale, SPARK_GROWTH + 0.12 * (scale - SPARK_GROWTH)));

		u.time.value = t;
		u.lightMix.value = backgroundMix(t);
		u.dusk.value = smooth(t, C.duskFrom, 3.85);
		u.wake.value = smooth(t, C.spark, 0.44) * (1 - smooth(t, 1.54, 1.85));
		u.glass.value = smooth(t, 1.59, 1.95) * (1 - smooth(t, C.release - 0.02, 2.67));
		u.radius.value = RADIUS * (1 - 0.6 * compression(t));
		u.charge.value = smooth(t, C.compress, 2.54) * (1 - smooth(t, 2.63, 2.94));
		u.swell.value = smooth(t, 2.52, 2.68) * (1 - smooth(t, 2.68, 3.04));
		u.wave.value = smooth(t, C.release, 2.69) * (1 - smooth(t, 2.89, 3.3));
		u.ring.value = 1.1 + RIPPLE_SPEED * (t - C.release);
		u.trace.value = smooth(t, C.launch, 0.77) * (1 - smooth(t, 2.835, TRACE_END));
		u.open.value = opening(t);
		u.divideAt.value = CAMERA_Z * (1 - smooth(t, 1.49, 1.61) + smooth(t, C.release, 2.76));
		u.bloomGain.value = BLOOM_GAIN * smooth(t, C.spark, .47) * (1 - smooth(t, 2.8, TRACE_END));
		const finish = finishAt(t, this.#finish);
		u.turn.value = finish.turn;
		u.polish.value = finish.polish;
		u.sheen.value = finish.sheen;
		u.sweep.value = mix(-6.8, 7.4, span(t, C.sheenFrom, C.sheenTo));
		u.shadow.value = finish.shadow;

		this.#body.visible = this.#faces.visible = t > 2.61;
		if (this.#faces.visible) this.#assemble(t);
		this.#motes.visible = t > C.release + 0.08 && t < 3.9;
		this.#back.visible = u.trace.value > 0;
		this.#front.visible = this.#back.visible && u.divideAt.value < CAMERA_Z;
		this.#reflection.visible = this.#back.visible;
		if (this.#back.visible) this.#ribbon.update(t, camera);

		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		renderer.render(this.#room, camera);
		if (this.#bloom && u.bloomGain.value > 0) {
			renderer.setRenderTarget(this.#bloom);
			renderer.render(this.#blur, camera);
		}
		renderer.setRenderTarget(null);
		renderer.render(this.#output, camera);
	}

	dispose(): void {
		for (const geometry of this.#geometries) geometry.dispose();
		for (const material of this.#materials) material.dispose();
		this.#target.dispose();
		this.#bloom?.dispose();
		this.#renderer.dispose();
	}
}
