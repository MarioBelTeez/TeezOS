import {
	AdditiveBlending, BufferAttribute, BufferGeometry, Color, DirectionalLight, HalfFloatType, Mesh,
	PerspectiveCamera, PlaneGeometry, PointLight, Scene, ShaderMaterial, Vector4, WebGLRenderer,
	WebGLRenderTarget, type Material, type WebGLCubeRenderTarget,
} from "three";
import { logoBody, logoFaces } from "../../logo.ts";
import type { SceneOptions, StartupScene } from "../../scene.ts";
import { mix, pulse, smooth, span } from "../../timeline.ts";
import { CUES as C } from "./cues.ts";
import { armGeometry, boreGeometry, ringGeometry, wallGeometry } from "./machine.ts";
import { artwork, controls, metal, studio } from "./materials.ts";
import {
	armAt, boreAt, cameraAt, finishAt, machineAt, packetAt, pieceAt, pilotAt, registerAt, ringAt, VIEW_HEIGHT, wallAt, waveAt,
} from "./motion.ts";
import * as optics from "./optics.ts";

const DARK = new Color(0x070607).convertLinearToSRGB();
const STUDIO_LEVEL = 0.72;
const KEY_POWER = 1.35;
const PILOT_POWER = 54;
const BLOOM_GAIN = 0.115;
const BLOOM_SCALE = 6;
const MIN_STROKE = 1.65;
const JAW_TRAVEL = 1.62;

export class ReactorScene implements StartupScene {
	readonly #renderer: WebGLRenderer;
	readonly #camera = new PerspectiveCamera(30, 1, 0.1, 200);
	readonly #room = new Scene();
	readonly #output = new Scene();
	readonly #blur = new Scene();
	readonly #environment: WebGLCubeRenderTarget;
	readonly #target: WebGLRenderTarget;
	readonly #bloom: WebGLRenderTarget | null;
	readonly #theme: Color;
	readonly #key = new DirectionalLight(0xfffaf7);
	readonly #source = new PointLight(0xff1434, 0, 17, 2);
	readonly #u = controls();
	readonly #geometry = new Set<BufferGeometry>();
	readonly #materials = new Set<Material>();
	readonly #rings: Mesh[] = [];
	readonly #drives: Vector4[] = [];
	readonly #pose = new Vector4();
	readonly #wall: Mesh;
	readonly #wallDrive = new Vector4();
	readonly #bore: Mesh;
	readonly #boreDrive = new Vector4();
	readonly #jaws: Mesh;
	readonly #jawDrive = new Vector4();
	readonly #instrument: Mesh;
	readonly #body: Mesh;
	readonly #faces: Mesh;

	constructor({ canvas, quality, background }: SceneOptions) {
		const renderer = this.#renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
		this.#theme = new Color(background).convertLinearToSRGB();
		this.#target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: quality.samples, resolveDepthBuffer: false });
		this.#bloom = quality.bloom ? new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }) : null;
		const u = this.#u;
		this.#environment = studio(renderer);
		this.#room.environment = this.#environment.texture;
		this.#room.background = u.backdrop.value;
		this.#key.position.set(-5, 7, 5);
		this.#source.position.set(0, 0, 1.8);
		this.#room.add(this.#key, this.#source);
		for (let i = 0; i < C.locks.length; i++) {
			const drive = new Vector4();
			this.#drives.push(drive);
			this.#rings.push(this.#mesh(this.#room, ringGeometry(i, quality.detail), metal(u, drive, false)));
		}
		this.#wall = this.#mesh(this.#room, wallGeometry(quality.detail), metal(u, this.#wallDrive, false));
		this.#bore = this.#mesh(this.#room, boreGeometry(), metal(u, this.#boreDrive, false));
		this.#jaws = this.#mesh(this.#room, armGeometry(), metal(u, this.#jawDrive, true));
		this.#body = this.#mesh(this.#room, logoBody(), artwork(u, false));
		this.#faces = this.#mesh(this.#room, logoFaces(), artwork(u, true));
		this.#instrument = this.#mesh(this.#room, new PlaneGeometry(14, 14), new ShaderMaterial({
			uniforms: u, vertexShader: optics.instrumentVertex, fragmentShader: optics.instrumentFragment,
			transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
		}));
		this.#instrument.position.z = 0.84;

		const triangle = new BufferGeometry();
		triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
		const screen = { vertexShader: optics.screenVertex, depthTest: false, depthWrite: false, toneMapped: false };
		const picture = { value: this.#target.texture };
		if (this.#bloom) {
			this.#mesh(this.#blur, triangle, new ShaderMaterial({
				...screen, uniforms: { ...u, picture }, fragmentShader: optics.bloomFragment,
			}));
		}
		this.#mesh(this.#output, triangle, new ShaderMaterial({
			...screen, fragmentShader: optics.outputFragment, defines: this.#bloom ? { BLOOM: 1 } : {},
			uniforms: { ...u, picture, bloomMap: { value: this.#bloom?.texture ?? null } },
		}));
	}

	#mesh(scene: Scene, geometry: BufferGeometry, material: Material): Mesh {
		this.#geometry.add(geometry);
		this.#materials.add(material);
		const mesh = new Mesh(geometry, material);
		mesh.frustumCulled = false;
		scene.add(mesh);
		return mesh;
	}

	async prepare(): Promise<void> {
		// Compile against the real destinations. Only the last pass encodes sRGB.
		const renderer = this.#renderer;
		renderer.initTexture(this.#u.brush.value);
		renderer.setRenderTarget(this.#target);
		const room = renderer.compileAsync(this.#room, this.#camera);
		if (this.#bloom) renderer.setRenderTarget(this.#bloom);
		const blur = this.#bloom ? renderer.compileAsync(this.#blur, this.#camera) : null;
		renderer.setRenderTarget(null);
		await Promise.all([room, blur, renderer.compileAsync(this.#output, this.#camera)]);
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
		this.#u.stroke.value = Math.max(0.022, MIN_STROKE * VIEW_HEIGHT / (2 * h * camera.zoom));
	}

	#position(t: number): void {
		const u = this.#u;
		const turn = registerAt(t);
		for (let i = 0; i < this.#rings.length; i++) {
			const mesh = this.#rings[i]!;
			const p = ringAt(this.#pose, i, t);
			u.ages.value.setComponent(i, t - C.locks[i]!);
			mesh.visible = p.w > 0;
			mesh.rotation.z = p.x;
			mesh.position.z = p.z;
			this.#drives[i]!.set(p.y, p.w, t - C.locks[i]!, p.x - turn);
		}
		const release = smooth(t, C.retract + 0.18, C.retract + 0.49);
		const jaws = machineAt(t) * (1 - release);
		u.jawShadow.value = jaws;
		this.#jaws.visible = jaws > 0;
		this.#jaws.rotation.z = this.#instrument.rotation.z = turn;
		this.#jaws.position.z = 0.53 * release;
		this.#jawDrive.set(0, jaws, t - C.calibrate, 0);
		for (let i = 0; i < 6; i++) u.arms.value[i] = JAW_TRAVEL * (1 - armAt(i, t));
		this.#wallDrive.set(0, wallAt(t), t - C.locks[0], 0);
		this.#wall.visible = this.#wallDrive.y > 0;
		this.#boreDrive.set(0, boreAt(t), t - C.locks[3], 0);
		this.#bore.visible = this.#boreDrive.y > 0;
		this.#bore.rotation.z = turn;
		this.#body.visible = this.#faces.visible = t > C.ignite;
		for (let i = 0; i < u.pose.value.length; i++) pieceAt(u.pose.value[i]!, i, t);
	}

	#light(t: number): void {
		const u = this.#u;
		const finish = u.finish.value = finishAt(t);
		u.backdrop.value.copy(this.#theme).lerp(DARK, finish).convertSRGBToLinear();
		const pilot = u.pilot.value = pilotAt(t);
		const change = smooth(t, 0.47, 1.72);
		const power = (0.042 * pilot + change) * (1 - smooth(t, 4.04, C.clear));
		this.#key.intensity = KEY_POWER * power;
		this.#room.environmentIntensity = STUDIO_LEVEL * power;
		let answer = 0;
		for (let i = 0; i < C.locks.length; i++) answer += pulse(t, C.locks[i]!, 0.035, 0.077);
		this.#source.position.z = mix(mix(1.2, -5.5, smooth(t, C.turn, C.charge)), 4.9, smooth(t, C.ignite, 3.51));
		this.#source.intensity = PILOT_POWER * (pilot + 0.64 * answer * (1 - smooth(t, 2.1, 2.4)) + 1.7 * pulse(t, C.ignite, 0.08, 0.115))
			* (1 - smooth(t, 3.88, 4.28));
		u.marks.value = smooth(t, C.calibrate, 2.09) * (1 - smooth(t, C.retract, 4.14));
		u.scan.value = 2 * Math.PI / 3 - 4.32 * (1 - smooth(t, C.calibrate, 2.62));
		u.shaft.value = smooth(t, C.calibrate, C.hold) * (1 - smooth(t, C.ignite, 3.62));
		this.#instrument.visible = pilot + u.shaft.value + u.marks.value > 0;
		u.packet.value = packetAt(t);
		u.charging.value = smooth(t, C.calibrate, 2.21) * (1 - smooth(t, 3.17, C.hold));
		const breath = smooth(t, 3.21, C.hold) - smooth(t, C.ignite, 3.65);
		u.current.value = (0.16 + 0.23 * smooth(t, C.charge, C.align) - 0.21 * breath) * (1 - smooth(t, C.retract, 4.42));
		u.wave.value = waveAt(t);
		u.sheen.value = smooth(t, C.sheenFrom, 3.81) * (1 - smooth(t, 4.22, C.sheenTo));
		u.sweep.value = mix(-6.45, 6.65, span(t, C.sheenFrom, C.sheenTo));
		u.bloomGain.value = BLOOM_GAIN * smooth(t, C.spark, 0.29) * (1 - smooth(t, C.retract, 4.33));
	}

	draw(seconds: number): void {
		const t = Math.min(seconds, C.end);
		const camera = this.#camera;
		cameraAt(camera, t);
		this.#position(t);
		this.#light(t);
		const renderer = this.#renderer;
		renderer.setRenderTarget(this.#target);
		renderer.render(this.#room, camera);
		if (this.#bloom && this.#u.bloomGain.value > 0) {
			renderer.setRenderTarget(this.#bloom);
			renderer.render(this.#blur, camera);
		}
		renderer.setRenderTarget(null);
		renderer.render(this.#output, camera);
	}

	dispose(): void {
		for (const g of this.#geometry) g.dispose();
		for (const m of this.#materials) m.dispose();
		this.#u.brush.value.dispose();
		this.#environment.dispose();
		this.#target.dispose();
		this.#bloom?.dispose();
		this.#renderer.dispose();
	}
}
