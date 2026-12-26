import {
	Color,
	DirectionalLight,
	GridHelper,
	type Group,
	type Material,
	Mesh,
	Object3D,
	PMREMGenerator,
	PerspectiveCamera,
	Scene,
	Sphere,
	Vector3,
	WebGLRenderer,
	type WebGLRenderTarget,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { boundsOf, disposeObject } from "./load-model.ts";

/**
 * Draws one model into a host element. A frame is drawn only when something
 * changed (a drag, a new size, a toggle) or while the model turns, and never
 * while the panel is closed, behind another tab or the window is hidden.
 */

/** One slow turn a minute, at 30 frames a second: smooth enough, and half the work of 60. */
const TURN_PER_MS = (2 * Math.PI) / 60_000;
const TURN_FRAME_MS = 1000 / 31;

export type ViewerEvents = {
	/** The graphics driver dropped the picture; the viewer has to be made again. */
	readonly onLost: () => void;
	/** The user took hold of the model, so it no longer turns by itself. */
	readonly onGrab: () => void;
};

export type ViewerColors = { readonly background: string; readonly grid: string };

export class ModelViewer {
	readonly #host: HTMLElement;
	readonly #events: ViewerEvents;
	readonly #renderer: WebGLRenderer;
	readonly #scene = new Scene();
	readonly #camera = new PerspectiveCamera(40, 1, 0.1, 1000);
	readonly #controls: OrbitControls;
	readonly #environment: WebGLRenderTarget;
	readonly #resize: ResizeObserver;
	readonly #bounds = new Sphere(new Vector3(), 1);
	#model: Group | null = null;
	#floor = 0;
	#grid: GridHelper | null = null;
	#gridOn = true;
	#gridColor = "#444444";
	#wireframe = false;
	#turning = false;
	#lastTurn = 0;
	#frame = 0;
	#visible = false;
	#fitted = false;
	#disposed = false;

	/** Throws when WebGL is not available. */
	constructor(host: HTMLElement, events: ViewerEvents) {
		this.#host = host;
		this.#events = events;
		this.#renderer = new WebGLRenderer({ antialias: true });
		this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		const canvas = this.canvas;
		canvas.className = "block h-full w-full cursor-grab touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-red";
		canvas.tabIndex = 0;
		// The arrow keys belong to the model here, not to a screen reader's browsing.
		canvas.setAttribute("role", "application");
		canvas.addEventListener("webglcontextlost", this.#onLost);
		canvas.addEventListener("keydown", this.#onKey);
		host.append(canvas);

		// A plain room as the light source, so metal has something to reflect. It is geometry, not a downloaded picture.
		const generator = new PMREMGenerator(this.#renderer);
		const room = new RoomEnvironment();
		this.#environment = generator.fromScene(room, 0.04);
		room.dispose();
		generator.dispose();
		this.#scene.environment = this.#environment.texture;
		this.#scene.environmentIntensity = 0.55;
		const sun = new DirectionalLight("#ffffff", 1.5);
		sun.position.set(3, 6, 4);
		this.#scene.add(sun);

		this.#controls = new OrbitControls(this.#camera, canvas);
		this.#controls.addEventListener("change", this.#request);
		this.#controls.addEventListener("start", events.onGrab);

		this.#resize = new ResizeObserver(this.#onResize);
		this.#resize.observe(host);
		document.addEventListener("visibilitychange", this.#request);
	}

	get canvas(): HTMLCanvasElement {
		return this.#renderer.domElement;
	}

	/** Frees the model, for when the next one is being read or did not open. */
	clear(): void {
		this.#clearModel();
		this.#request();
	}

	/** Shows this model and frees the one before it. Throws a ModelError, and changes nothing, when there is nothing to point the camera at. */
	setModel(model: Group, label: string): void {
		const box = boundsOf(model);
		this.#clearModel();
		this.#model = model;
		this.#scene.add(model);
		box.getBoundingSphere(this.#bounds);
		this.#floor = box.min.y;
		this.canvas.setAttribute("aria-label", label);
		this.#applyWireframe();
		this.#buildGrid();
		this.fit();
	}

	/** The whole model in view, from the front, a little above and to the side. */
	fit = (): void => {
		const { center, radius } = this.#bounds;
		const vertical = (this.#camera.fov * Math.PI) / 360;
		const narrow = Math.min(vertical, Math.atan(Math.tan(vertical) * this.#camera.aspect));
		const distance = (radius * 1.08) / Math.sin(narrow);
		this.#camera.near = radius / 100;
		this.#camera.far = radius * 200;
		this.#camera.updateProjectionMatrix();
		this.#controls.minDistance = radius / 20;
		this.#controls.maxDistance = radius * 60;
		this.#controls.target.copy(center);
		this.#camera.position.copy(center).addScaledVector(new Vector3(0.62, 0.42, 1).normalize(), distance);
		this.#controls.update();
		this.#request();
	};

	zoom(closer: boolean): void {
		if (closer) this.#controls.dollyIn(0.8);
		else this.#controls.dollyOut(0.8);
		this.#request();
	}

	setColors(colors: ViewerColors): void {
		this.#scene.background = new Color(colors.background);
		this.#gridColor = colors.grid;
		this.#buildGrid();
		this.#request();
	}

	setGrid(on: boolean): void {
		this.#gridOn = on;
		if (this.#grid) this.#grid.visible = on;
		this.#request();
	}

	setWireframe(on: boolean): void {
		this.#wireframe = on;
		this.#applyWireframe();
		this.#request();
	}

	setTurning(on: boolean): void {
		this.#turning = on;
		this.#lastTurn = 0;
		this.#request();
	}

	/** The picture on screen as a PNG and a small copy, the shape the chat takes. */
	picture(): { readonly url: string; readonly thumb: string } {
		this.#draw();
		const source = this.canvas;
		const shrink = (edge: number, type: string, quality?: number): string => {
			const scale = Math.min(1, edge / Math.max(source.width, source.height));
			const copy = document.createElement("canvas");
			copy.width = Math.max(1, Math.round(source.width * scale));
			copy.height = Math.max(1, Math.round(source.height * scale));
			copy.getContext("2d")?.drawImage(source, 0, 0, copy.width, copy.height);
			return copy.toDataURL(type, quality);
		};
		return { url: shrink(1280, "image/png"), thumb: shrink(320, "image/webp", 0.85) };
	}

	async toGlb(): Promise<Blob> {
		const model = this.#requireModel();
		// The exporter writes a wireframe as lines, so it is off while saving.
		this.#eachMaterial((material) => {
			if ("wireframe" in material) material.wireframe = false;
		});
		try {
			const data = await new GLTFExporter().parseAsync(model, { binary: true });
			return new Blob([data as ArrayBuffer], { type: "model/gltf-binary" });
		} finally {
			this.#applyWireframe();
		}
	}

	/** STL has no colours, and z is up in it: without the turn a printed lamp would lie on its side. */
	toStl(): Blob {
		const model = this.#requireModel();
		const upright = new Object3D();
		upright.rotation.x = Math.PI / 2;
		const parent = model.parent;
		upright.add(model);
		upright.updateMatrixWorld(true);
		try {
			const data = new STLExporter().parse(upright, { binary: true });
			return new Blob([data as DataView<ArrayBuffer>], { type: "model/stl" });
		} finally {
			parent?.add(model);
			model.updateMatrixWorld(true);
		}
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		cancelAnimationFrame(this.#frame);
		this.#resize.disconnect();
		document.removeEventListener("visibilitychange", this.#request);
		this.canvas.removeEventListener("webglcontextlost", this.#onLost);
		this.canvas.removeEventListener("keydown", this.#onKey);
		this.#controls.dispose();
		this.#clearModel();
		this.#clearGrid();
		this.#environment.dispose();
		this.#renderer.dispose();
		// Chromium allows a page about 16 of these; give it back now rather than whenever it is collected.
		if (!this.#renderer.getContext().isContextLost()) this.#renderer.forceContextLoss();
		this.canvas.remove();
	}

	#requireModel(): Group {
		if (!this.#model) throw new Error("no model");
		return this.#model;
	}

	#clearModel(): void {
		if (!this.#model) return;
		this.#scene.remove(this.#model);
		disposeObject(this.#model);
		this.#model = null;
	}

	#clearGrid(): void {
		if (!this.#grid) return;
		this.#scene.remove(this.#grid);
		this.#grid.dispose();
		this.#grid = null;
	}

	/** Squares of 1, 2 or 5 times a power of ten, about ten across the model. */
	#buildGrid(): void {
		this.#clearGrid();
		const { center, radius } = this.#bounds;
		const rough = radius / 4;
		const power = 10 ** Math.floor(Math.log10(rough));
		const step = ([1, 2, 5].find((n) => n * power >= rough) ?? 10) * power;
		const cells = 2 * Math.ceil((radius * 2) / step);
		this.#grid = new GridHelper(cells * step, cells, this.#gridColor, this.#gridColor);
		// Just under the model, so a flat base does not flicker against it.
		this.#grid.position.set(Math.round(center.x / step) * step, this.#floor - radius * 0.004, Math.round(center.z / step) * step);
		this.#grid.visible = this.#gridOn;
		this.#scene.add(this.#grid);
	}

	#eachMaterial(visit: (material: Material & { wireframe?: boolean }) => void): void {
		this.#model?.traverse((object) => {
			if (!(object instanceof Mesh)) return;
			for (const material of Array.isArray(object.material) ? object.material : [object.material]) visit(material);
		});
	}

	#applyWireframe(): void {
		this.#eachMaterial((material) => {
			if ("wireframe" in material) material.wireframe = this.#wireframe;
		});
	}

	#draw(): void {
		if (!this.#disposed && this.#visible) this.#renderer.render(this.#scene, this.#camera);
	}

	/** At most one frame waits at a time. */
	#request = (): void => {
		if (this.#disposed || !this.#visible || this.#frame !== 0 || document.hidden) return;
		this.#frame = requestAnimationFrame(this.#onFrame);
	};

	#onFrame = (now: number): void => {
		this.#frame = 0;
		if (!this.#turning) {
			this.#draw();
			return;
		}
		const passed = this.#lastTurn === 0 ? TURN_FRAME_MS : now - this.#lastTurn;
		if (passed >= TURN_FRAME_MS) {
			this.#lastTurn = now;
			// Capped, so it does not jump after the panel was hidden.
			this.#controls.rotateLeft(Math.min(passed, 100) * TURN_PER_MS);
			this.#draw();
		}
		this.#request();
	};

	/** Zero size is a closed panel or a tab behind another one: nothing is drawn until it comes back. */
	#onResize = (): void => {
		const { clientWidth: width, clientHeight: height } = this.#host;
		this.#visible = width > 0 && height > 0;
		if (!this.#visible) {
			cancelAnimationFrame(this.#frame);
			this.#frame = 0;
			return;
		}
		this.#renderer.setSize(width, height, false);
		this.#camera.aspect = width / height;
		this.#camera.updateProjectionMatrix();
		// The first real size is what the model has to fit in.
		if (this.#model && !this.#fitted) this.fit();
		this.#fitted = true;
		// Setting the size cleared the picture: draw now, not a frame later, so a drag of the panel edge does not flash.
		this.#draw();
		this.#request();
	};

	#onLost = (event: Event): void => {
		event.preventDefault();
		this.#events.onLost();
	};

	/** The keyboard does what the mouse does: arrows turn, + and - zoom, Home fits. */
	#onKey = (event: KeyboardEvent): void => {
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		const step = Math.PI / 24;
		if (event.key === "ArrowLeft") this.#controls.rotateLeft(step);
		else if (event.key === "ArrowRight") this.#controls.rotateLeft(-step);
		else if (event.key === "ArrowUp") this.#controls.rotateUp(step);
		else if (event.key === "ArrowDown") this.#controls.rotateUp(-step);
		else if (event.key === "+" || event.key === "=") this.zoom(true);
		else if (event.key === "-") this.zoom(false);
		else if (event.key === "Home" || event.key === "0") this.fit();
		else return;
		event.preventDefault();
		this.#events.onGrab();
		this.#request();
	};
}
