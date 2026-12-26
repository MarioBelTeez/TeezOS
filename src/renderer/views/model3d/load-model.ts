import { Box3, BufferAttribute, BufferGeometry, type Group, Line, LoadingManager, type Material, Mesh, MeshStandardMaterial, type Object3D, Points, type Texture, TextureLoader, Group as ThreeGroup } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { type RawMesh, readObj, readStl } from "./mesh-readers.ts";
import { MODEL_LIMITS, ModelError, damaged, prepareGltf, type ModelFormat } from "./model-files.ts";

/** A model file as three.js objects, checked before (model-files.ts) and after reading. */

const PLAIN = "#a3a8b0";
const plain = (): MeshStandardMaterial => new MeshStandardMaterial({ color: PLAIN, roughness: 0.6 });

export type ModelStats = { readonly meshes: number; readonly triangles: number };

export function modelStats(root: Object3D): ModelStats {
	let meshes = 0;
	let triangles = 0;
	root.traverse((object) => {
		if (!(object instanceof Mesh)) return;
		meshes += 1;
		const { index, attributes } = object.geometry;
		triangles += Math.floor((index?.count ?? attributes["position"]?.count ?? 0) / 3);
	});
	return { meshes, triangles };
}

function texturesOf(material: Material): Texture[] {
	return Object.values(material).filter((value): value is Texture => typeof value === "object" && value !== null && (value as { isTexture?: boolean }).isTexture === true);
}

/** Frees what the graphics card holds for these objects. */
export function disposeObject(root: Object3D): void {
	root.traverse((object) => {
		if (!("geometry" in object) || !("material" in object)) return;
		(object as Mesh).geometry.dispose();
		const materials = (object as Mesh).material;
		for (const material of Array.isArray(materials) ? materials : [materials]) {
			for (const texture of texturesOf(material)) texture.dispose();
			material.dispose();
		}
	});
}

/** Farther than this and the camera's own sums overflow. */
const FARTHEST = 1e15;

/** The box around a model. Throws when there is nothing in it, or nothing a camera can be pointed at. */
export function boundsOf(root: Object3D): Box3 {
	root.updateMatrixWorld(true);
	const box = new Box3().setFromObject(root);
	const corners = [...box.min.toArray(), ...box.max.toArray()];
	const radius = box.min.distanceTo(box.max) / 2;
	if (box.isEmpty() || radius < 1e-13) throw new ModelError("This model has nothing to show: all of it is in one point.");
	if (!Number.isFinite(radius) || corners.some((n) => !(Math.abs(n) <= FARTHEST))) throw new ModelError("This model is damaged: its size or place is not a number Canvas can draw.");
	return box;
}

/** The last look before drawing: sizes the checks could not see, and numbers that are not numbers. */
function checkLoaded(root: Object3D): void {
	const extra: Object3D[] = [];
	const pictures = new Set<{ readonly width?: number; readonly height?: number }>();
	let pieces = 0;
	let points = 0;
	root.traverse((object) => {
		// A file's own lights and cameras would fight the viewer's.
		if ((object as { isLight?: boolean }).isLight || (object as { isCamera?: boolean }).isCamera) extra.push(object);
		// Lines and points are drawn too, so they are checked like meshes.
		if (!(object instanceof Mesh || object instanceof Line || object instanceof Points)) return;
		const { index, attributes } = object.geometry as BufferGeometry;
		const position = attributes["position"];
		pieces += 1;
		points += index?.count ?? position?.count ?? 0;
		const numbers = position?.array ?? [];
		for (let i = 0; i < numbers.length; i++) if (!Number.isFinite(numbers[i])) throw new ModelError("This file is damaged: some of its points are not numbers.");
		const materials = object.material as Material | Material[];
		for (const material of Array.isArray(materials) ? materials : [materials]) {
			for (const texture of texturesOf(material)) if (texture.image) pictures.add(texture.image as { width?: number; height?: number });
		}
	});
	for (const object of extra) object.removeFromParent();
	let pixels = 0;
	for (const picture of pictures) pixels += (picture.width ?? 0) * (picture.height ?? 0);
	if (pixels > MODEL_LIMITS.pixels) throw new ModelError("The pictures in this model are too big for Canvas.");
	if (modelStats(root).triangles === 0) throw new ModelError("This model has no surfaces to show.");
	if (pieces > MODEL_LIMITS.meshes || points > MODEL_LIMITS.triangles * 3) {
		throw new ModelError(`This model is too big for Canvas. The most is ${MODEL_LIMITS.triangles.toLocaleString("en")} triangles in ${MODEL_LIMITS.meshes.toLocaleString("en")} parts.`);
	}
	boundsOf(root);
}

async function readGltf(bytes: Uint8Array, format: "glb" | "gltf"): Promise<Group> {
	const file = prepareGltf(bytes, format);
	const manager = new LoadingManager();
	// The loader makes a blob: address for each picture and forgets it when the picture does not open.
	const blobs = new Set<string>();
	let over = false;
	// prepareGltf already refused every outside address. If one ever got past it, it goes nowhere.
	manager.setURLModifier((url) => {
		if (/^blob:/i.test(url)) {
			if (over) {
				URL.revokeObjectURL(url);
				return "data:,";
			}
			blobs.add(url);
			return url;
		}
		return /^data:/i.test(url) ? url : "data:,";
	});
	const loader = new GLTFLoader(manager);
	loader.register((parser) => {
		// The default loader fetch()es pictures, which the CSP blocks; this one uses an <img>, which it allows for blob: and data:.
		parser.textureLoader = new TextureLoader(manager);
		return { name: "teezos-embedded-images" };
	});
	try {
		return (await loader.parseAsync(file, "")).scene;
	} finally {
		over = true;
		for (const url of blobs) URL.revokeObjectURL(url);
	}
}

function meshOf(raw: RawMesh): Mesh {
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(raw.positions, 3));
	if (raw.normals) geometry.setAttribute("normal", new BufferAttribute(raw.normals, 3));
	else geometry.computeVertexNormals();
	return new Mesh(geometry, plain());
}

export async function loadModelFile(bytes: Uint8Array, format: ModelFormat): Promise<{ readonly root: Group; readonly notice: string | null }> {
	let root: Group;
	let notice: string | null = null;
	try {
		if (format === "stl") {
			const mesh = meshOf(readStl(bytes));
			// STL files are drawn with z up, as 3D printers use them; the viewer has y up.
			mesh.rotation.x = -Math.PI / 2;
			root = new ThreeGroup().add(mesh);
		} else if (format === "obj") {
			const obj = readObj(bytes);
			notice = obj.notice;
			root = new ThreeGroup().add(meshOf(obj));
		} else {
			root = await readGltf(bytes, format);
		}
	} catch (error) {
		if (error instanceof ModelError) throw error;
		throw damaged();
	}
	try {
		checkLoaded(root);
	} catch (error) {
		disposeObject(root);
		throw error;
	}
	return { root, notice };
}
