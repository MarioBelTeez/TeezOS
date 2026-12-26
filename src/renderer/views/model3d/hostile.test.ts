import { describe, expect, it } from "vitest";
import { buildScene } from "./build-scene.ts";
import { imageSize } from "./image-size.ts";
import { boundsOf, loadModelFile } from "./load-model.ts";
import { parseScene } from "./scene-format.ts";
import { MODEL_LIMITS, ModelError, prepareGltf } from "./model-files.ts";
import { readStl } from "./mesh-readers.ts";

/** Files made to crash or freeze the window. Each has to be refused, and quickly. */

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const json = (value: unknown): Uint8Array => text(JSON.stringify(value));
const TRIANGLE = "v 0 0 0\nv 1 0 0\nv 0 1 0\n";
const POINTS = `data:application/octet-stream;base64,${Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString("base64")}`;
const gltf = (change: object = {}): object => ({
	asset: { version: "2.0" },
	scene: 0,
	scenes: [{ nodes: [0] }],
	nodes: [{ mesh: 0 }],
	meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
	accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
	bufferViews: [{ buffer: 0, byteLength: 36 }],
	buffers: [{ byteLength: 36, uri: POINTS }],
	...change,
});
const refuse = (value: object, message: RegExp): void => expect(() => prepareGltf(json(value), "gltf")).toThrow(message);
const quick = async (work: () => unknown): Promise<void> => {
	const start = performance.now();
	await work();
	expect(performance.now() - start).toBeLessThan(1500);
};

describe("hostile .stl", () => {
	it.each(["SOLID facet ", "     solid facet ", "\tSolid facet "])("a tiny file starting %j cannot claim 100 million triangles", (head) => {
		const file = new Uint8Array(84).fill(32);
		file.set(text(head));
		new DataView(file.buffer).setUint32(80, 100_000_000, true);
		expect(() => readStl(file)).toThrow(ModelError);
	});
	it("an endless list of solids and facets is read once", () =>
		quick(() => expect(loadModelFile(text(`solid s\n${"solid facet\n".repeat(60_000)}`), "stl")).rejects.toThrow(ModelError)));
});

describe("hostile .obj", () => {
	it("one face with a million corners", () => quick(() => expect(loadModelFile(text(`${TRIANGLE}f 1${" 1".repeat(1_000_000)}`), "obj")).rejects.toThrow(/too big|corners/)));
	it("only empty lines", () => quick(() => expect(loadModelFile(text("\n".repeat(200_000)), "obj")).rejects.toThrow(ModelError)));
	it("a hundred thousand objects open as one", async () => {
		const { root } = await loadModelFile(text(TRIANGLE + "o x\nf 1 2 3\n".repeat(100_000)), "obj");
		expect(root.children).toHaveLength(1);
	});
	it("broken points on a line or point element do not reach the camera", async () => {
		const { root } = await loadModelFile(text(`${TRIANGLE}v NaN 0 0\nf 1 2 3\nl 1 4\np 4\n`), "obj");
		expect(root.children).toHaveLength(1);
	});
});

describe("hostile glTF", () => {
	it("a mesh of very many primitives", () => {
		refuse(gltf({ meshes: [{ primitives: Array.from({ length: MODEL_LIMITS.meshes + 1 }, () => ({ attributes: { POSITION: 0 } })) }] }), /too many parts/);
	});
	it("primitives are counted for every place the mesh is used", () => {
		const primitives = Array.from({ length: 100 }, () => ({ attributes: { POSITION: 0 } }));
		refuse(gltf({ meshes: [{ primitives }], nodes: Array.from({ length: 51 }, () => ({ mesh: 0 })) }), /too many parts/);
	});
	it.each([5, 6])("strips and fans count as the triangles they become (mode %i)", (mode) => {
		refuse(gltf({ meshes: [{ primitives: [{ mode, attributes: { POSITION: 0 } }] }], accessors: [{ componentType: 5126, count: 3_000_000, type: "VEC3" }] }), /too big/);
	});
	it("buffer views that all copy the same data", () => {
		const size = 1_000_000;
		const uri = `data:application/octet-stream;base64,${Buffer.alloc(size).toString("base64")}`;
		refuse(gltf({ buffers: [{ byteLength: size, uri }], bufferViews: Array.from({ length: 500 }, () => ({ buffer: 0, byteLength: size })) }), /too big/);
	});
	it("points that are not numbers on lines and points", async () => {
		const data = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, Number.NaN, 0, 0]).buffer);
		for (const mode of [0, 1, 2, 3]) {
			const file = gltf({
				meshes: [{ primitives: [{ attributes: { POSITION: 0 } }, { mode, attributes: { POSITION: 1 } }] }],
				accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }, { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" }],
				bufferViews: [{ buffer: 0, byteLength: 48 }],
				buffers: [{ byteLength: 48, uri: `data:;base64,${data.toString("base64")}` }],
			});
			await expect(loadModelFile(json(file), "gltf"), `mode ${mode}`).rejects.toThrow(/not numbers/);
		}
	});
	it("a node scaled or moved past what can be drawn", async () => {
		for (const node of [{ scale: [1e200, 1e200, 1e200] }, { translation: [1e308, 0, 0] }, { scale: [0, 0, 0] }]) await expect(loadModelFile(json(gltf({ nodes: [{ mesh: 0, ...node }] })), "gltf")).rejects.toThrow(ModelError);
	});
	it("a picture far bigger than its file, counted once for each image", () => {
		const png = Buffer.alloc(64);
		png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
		png.writeUInt32BE(4096, 16);
		png.writeUInt32BE(4096, 20);
		const file = (images: number): object =>
			gltf({ buffers: [{ byteLength: 36, uri: POINTS }, { byteLength: 64, uri: `data:;base64,${png.toString("base64")}` }], bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 1, byteLength: 64 }], images: Array.from({ length: images }, () => ({ bufferView: 1, mimeType: "image/png" })) });
		expect(() => prepareGltf(json(file(4)), "gltf")).not.toThrow();
		refuse(file(5), /pictures .* too big/);
	});
});

describe("picture sizes", () => {
	const file = (...parts: (string | number[])[]): Uint8Array => Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))));
	const APP0 = [0xff, 0xe0, 0, 4, 0, 0];
	it("reads every kind of header", () => {
		const jpeg = (sof: number): Uint8Array => file([0xff, 0xd8], APP0, [0xff, sof, 0, 17, 8, 0x01, 0x02, 0x03, 0x04, 3]);
		expect(imageSize(jpeg(0xc0))).toEqual({ width: 0x304, height: 0x102 });
		expect(imageSize(jpeg(0xc2))).toEqual({ width: 0x304, height: 0x102 });
		expect(imageSize(file("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0, 0, 0, 0], [0xff, 0x3f, 0], [0xff, 0x1f, 0]))).toEqual({ width: 16384, height: 8192 });
		// 14 bits each, less one: 300 x 17
		expect(imageSize(file("RIFF", [0, 0, 0, 0], "WEBPVP8L", [0, 0, 0, 0, 0x2f], [0x2b, 0x01, 0x04, 0]))).toEqual({ width: 300, height: 17 });
		expect(imageSize(file("RIFF", [0, 0, 0, 0], "WEBPVP8 ", [0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a], [0x2c, 0x01, 0x11, 0]))).toEqual({ width: 300, height: 17 });
	});
	it("gives up on anything cut off, unknown or without pixels", () => {
		for (const bad of [[], "GIF89a....", "RIFF0000WEBPVP8X", [0xff, 0xd8, 0xff], [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0], [0xff, 0xd8, ...APP0], [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 0, 0, 0]]) expect(imageSize(file(bad))).toBeNull();
	});
});

describe("nothing to point the camera at", () => {
	it("a shape whose corners are all the same", () => {
		const result = parseScene(JSON.stringify({ parts: [{ shape: "extrude", outline: [[1, 1], [1, 1], [1, 1]], depth: 1 }] }));
		if (result.ok) expect(() => boundsOf(buildScene(result.scene))).toThrow(/nothing to show/);
		else expect(result.errors.join()).toMatch(/outline/);
	});
});

describe("files that only look strange", () => {
	const facet = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0];
	const binary = (head: string, extra: number): Uint8Array => {
		const out = Buffer.alloc(84 + 50 + extra);
		out.write(head, 0, "latin1");
		out.writeUInt32LE(1, 80);
		facet.forEach((n, i) => out.writeFloatLE(n, 84 + i * 4));
		return out;
	};
	it.each([["solid part", 0], ["solid part", 7], ["made by hand", 7]])("a binary .stl starting %j with %i bytes after it", async (head, extra) => {
		const { root } = await loadModelFile(binary(head, extra), "stl");
		expect(boundsOf(root).max.x).toBe(1);
	});
	it("an .obj with every kind of corner, counted from either end, and a face over two lines", async () => {
		const { root } = await loadModelFile(text(`# x\r\n${TRIANGLE}v 1 1 0\nvt 0 0\nvn 0 0 1\ng a\nf 1/1 2/1 3/1\nf 1//1 2//1 3//1\nf 1/1/1 \\\n 2/1/1 3/1/1\n f -4 -3 -2 -1\n`), "obj");
		const { geometry } = root.children[0] as import("three").Mesh;
		expect(geometry.attributes["position"]!.count).toBe(5 * 3);
		expect([...geometry.attributes["normal"]!.array].slice(-9, -6).map(Math.abs)).toEqual([0, 0, 1]);
	});
	it.each(["f 1 2 9", "f 0 1 2", "f 1 2 -9", "f a b c"])("an .obj face with a corner that is not there: %s", async (face) => {
		await expect(loadModelFile(text(`${TRIANGLE}${face}\n`), "obj")).rejects.toThrow(/damaged/);
	});
});
