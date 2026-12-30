import { BufferAttribute, BufferGeometry, LatheGeometry, Vector2 } from "three";

const FACETS = 80;

// Pack parts with a common shader into one indexed draw. The last attribute
// keeps the material and moving assembly independent of the vertex normals.
export class Parts {
	readonly #parts: { geometry: BufferGeometry; kind: number; group: number }[] = [];

	add(geometry: BufferGeometry, kind: number, group = 0): void {
		this.#parts.push({ geometry, kind, group });
	}

	lathe(profile: number[][], kind: number, group = 0, x = 0, y = 0, z = 0, segments = FACETS): void {
		const ring = new LatheGeometry(profile.map(([r, h]) => new Vector2(r, h)), segments);
		ring.rotateX(Math.PI / 2).translate(x, y, z);
		this.add(ring, kind, group);
	}

	build(): BufferGeometry {
		let vertices = 0, indices = 0;
		for (const { geometry: g } of this.#parts) {
			const count = g.getAttribute("position").count;
			vertices += count;
			indices += g.index?.count ?? count;
		}
		const p = new Float32Array(vertices * 3), n = new Float32Array(vertices * 3);
		const id = new Float32Array(vertices * 2);
		const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
		let v = 0, j = 0;
		for (const { geometry: g, kind, group } of this.#parts) {
			const pos = g.getAttribute("position"), normal = g.getAttribute("normal");
			p.set(pos.array, v * 3);
			n.set(normal.array, v * 3);
			for (let i = 0; i < pos.count; i++) {
				id[(v + i) * 2] = kind;
				id[(v + i) * 2 + 1] = group;
			}
			for (let i = 0; i < (g.index?.count ?? pos.count); i++) index[j++] = v + (g.index?.getX(i) ?? i);
			v += pos.count;
			g.dispose();
		}
		const g = new BufferGeometry();
		g.setAttribute("position", new BufferAttribute(p, 3));
		g.setAttribute("normal", new BufferAttribute(n, 3));
		g.setAttribute("part", new BufferAttribute(id, 2));
		g.setIndex(new BufferAttribute(index, 1));
		return g;
	}
}
