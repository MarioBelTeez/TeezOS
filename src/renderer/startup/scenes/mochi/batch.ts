import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Scene, type Texture, type Vector2, type Vector4 } from "three";
import { OVER } from "./puppet.ts";
import { SHEET_HEIGHT, SHEET_WIDTH, STICKERS, type StickerId } from "./stickers.ts";

/** Many stickers in one draw, painted in the order they are put. Refilled for every frame without allocating. */

const vertexShader = /* glsl */ `
attribute vec4 cell;
attribute vec4 place;
attribute vec4 paint;
attribute vec2 size;
uniform vec4 stage;
uniform vec2 wide;
varying vec2 at;
varying vec4 tint;

void main() {
	at = cell.xy + position.xy * cell.zw;
	tint = paint;
	vec2 p = (position.xy - 0.5) * vec2(1.0, -1.0) * size;
	float c = cos(place.z), s = sin(place.z);
	p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + place.xy;
	gl_Position = vec4((p * stage.z + stage.xy) / stage.w / wide, 0.0, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D sheet;
varying vec2 at;
varying vec4 tint;

void main() {
	gl_FragColor = texture2D(sheet, at) * vec4(tint.rgb, 1.0) * tint.a;
}`;


export class Batch {
	readonly #geometry = new InstancedBufferGeometry();
	readonly #material: ShaderMaterial;
	readonly #mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
	readonly #data: readonly InstancedBufferAttribute[];
	readonly #limit: number;
	#count = 0;

	constructor(world: Scene, limit: number, order: number, sheet: Texture, stage: { value: Vector4 }, wide: { value: Vector2 }) {
		this.#limit = limit;
		this.#geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
		this.#geometry.setIndex([0, 2, 1, 1, 2, 3]);
		const add = (name: string, width: number): InstancedBufferAttribute => {
			const attribute = new InstancedBufferAttribute(new Float32Array(limit * width), width);
			attribute.setUsage(DynamicDrawUsage);
			this.#geometry.setAttribute(name, attribute);
			return attribute;
		};
		this.#data = [add("cell", 4), add("place", 4), add("paint", 4), add("size", 2)];
		this.#material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { sheet: { value: sheet }, stage, wide }, ...OVER });
		this.#mesh = new Mesh(this.#geometry, this.#material);
		this.#mesh.frustumCulled = false;
		this.#mesh.renderOrder = order;
		world.add(this.#mesh);
	}

	start(): void {
		this.#count = 0;
	}

	/** `width` in units; `stretch` makes it taller than it is wide. White paint keeps its colours. */
	put(id: StickerId, x: number, y: number, width: number, angle = 0, alpha = 1, stretch = 1, red = 1, green = 1, blue = 1): void {
		if (this.#count >= this.#limit || alpha <= 0.002 || width === 0) return;
		const i = this.#count++, [cell, place, paint, size] = this.#data;
		const [cx, cy, cw, ch] = STICKERS[id];
		cell!.setXYZW(i, cx / SHEET_WIDTH, cy / SHEET_HEIGHT, cw / SHEET_WIDTH, ch / SHEET_HEIGHT);
		place!.setXYZW(i, x, y, angle, 0);
		paint!.setXYZW(i, red, green, blue, alpha);
		size!.setXY(i, width, ((width * ch) / cw) * stretch);
	}

	finish(): void {
		this.#geometry.instanceCount = this.#count;
		this.#mesh.visible = this.#count > 0;
		for (const attribute of this.#data) {
			attribute.clearUpdateRanges();
			attribute.addUpdateRange(0, this.#count * attribute.itemSize);
			attribute.needsUpdate = true;
		}
	}

	dispose(): void {
		this.#geometry.dispose();
		this.#material.dispose();
	}
}

