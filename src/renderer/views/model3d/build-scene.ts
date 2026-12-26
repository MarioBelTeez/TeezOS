import {
	BoxGeometry,
	BufferGeometry,
	CylinderGeometry,
	DoubleSide,
	ExtrudeGeometry,
	Float32BufferAttribute,
	FrontSide,
	Group,
	LatheGeometry,
	MathUtils,
	Mesh,
	MeshStandardMaterial,
	type Object3D,
	Path,
	PlaneGeometry,
	Shape,
	SphereGeometry,
	TorusGeometry,
	Vector2,
} from "three";
import type { FreeShape, PartLook, SceneModel, ScenePart, SizedShape, Vec2 } from "./scene-format.ts";

/** Turns a checked scene (scene-format.ts) into three.js meshes. Our code draws; the scene is only numbers. */

/** Sides of a round shape: smooth for a normal scene, coarser when there are hundreds of parts. */
const segmentsFor = (partCount: number): number => (partCount <= 200 ? 48 : partCount <= 800 ? 24 : 12);

const points = (list: readonly Vec2[]): Vector2[] => list.map(([x, y]) => new Vector2(x, y));

function geometryFor(source: SizedShape | FreeShape, sides: number): BufferGeometry {
	switch (source.shape) {
		case "box":
			return new BoxGeometry(...source.size);
		case "sphere":
			return new SphereGeometry(0.5, sides, Math.max(8, sides / 2)).scale(...source.size);
		case "cylinder":
			return new CylinderGeometry(0.5 * source.top, 0.5, 1, sides).scale(...source.size);
		case "cone":
			return new CylinderGeometry(0, 0.5, 1, sides).scale(...source.size);
		case "torus": {
			// Lies flat like a ring on a table; the height is how thick the ring is.
			const [width, height, depth] = source.size;
			return new TorusGeometry((width - height) / 2, height / 2, Math.max(8, sides / 3), sides).rotateX(-Math.PI / 2).scale(1, 1, depth / width);
		}
		case "plane":
			return new PlaneGeometry(source.size[0], source.size[2]).rotateX(-Math.PI / 2);
		case "extrude": {
			const shape = new Shape(points(source.outline));
			for (const hole of source.holes) shape.holes.push(new Path(points(hole)));
			return new ExtrudeGeometry(shape, { depth: source.depth, bevelEnabled: false }).translate(0, 0, -source.depth / 2);
		}
		case "lathe":
			return new LatheGeometry(points(source.profile), sides);
		case "mesh": {
			const indexed = new BufferGeometry();
			indexed.setAttribute("position", new Float32BufferAttribute(source.vertices.flat(), 3));
			indexed.setIndex(source.faces.flat());
			// Flat shading: a hand-written mesh has hard edges, and shared corners would smear the light over them.
			const flat = indexed.toNonIndexed();
			indexed.dispose();
			flat.computeVertexNormals();
			return flat;
		}
	}
}

/** Open or hand-made surfaces are drawn from both sides: their faces may point either way. */
const isOpen = (source: SizedShape | FreeShape): boolean => source.shape === "plane" || source.shape === "lathe" || source.shape === "mesh" || source.shape === "extrude";

export function buildScene(scene: SceneModel): Group {
	const sides = segmentsFor(scene.partCount);
	// Parts that look the same share one material.
	const materials = new Map<string, MeshStandardMaterial>();
	const materialFor = (look: PartLook, open: boolean): MeshStandardMaterial => {
		const key = JSON.stringify([look, open]);
		let material = materials.get(key);
		if (!material) {
			const clear = look.opacity < 1;
			material = new MeshStandardMaterial({
				color: look.color,
				metalness: look.metalness,
				roughness: look.roughness,
				opacity: look.opacity,
				transparent: clear,
				// Glass must not hide what stands behind or inside it.
				depthWrite: !clear,
				side: open ? DoubleSide : FrontSide,
			});
			materials.set(key, material);
		}
		return material;
	};

	const add = (part: ScenePart, parent: Object3D): void => {
		const object = part.kind === "group" ? new Group() : new Mesh(geometryFor(part.geometry, sides), materialFor(part.look, isOpen(part.geometry)));
		object.name = part.name;
		object.position.set(...part.position);
		const [x, y, z] = part.rotation;
		object.rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
		object.scale.set(...part.scale);
		parent.add(object);
		if (part.kind === "group") for (const child of part.parts) add(child, object);
	};

	const root = new Group();
	root.name = scene.name;
	for (const part of scene.parts) add(part, root);
	return root;
}
