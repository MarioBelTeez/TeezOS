import { describe, expect, it } from "vitest";
import { MODEL_LIMITS, ModelError, modelFormatForPath, prepareGltf } from "./model-files.ts";
import { readObj, readStl } from "./mesh-readers.ts";

type Json = Record<string, unknown>;
const bytes = (value: unknown): Uint8Array => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const base64 = (data: Uint8Array): string => Buffer.from(data).toString("base64");

/** One triangle: three points of three floats. */
const TRIANGLE = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const DATA_URI = `data:application/octet-stream;base64,${base64(TRIANGLE)}`;

const gltf = (change: Json = {}): Json => ({
	asset: { version: "2.0" },
	scene: 0,
	scenes: [{ nodes: [0] }],
	nodes: [{ mesh: 0 }],
	meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
	accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
	bufferViews: [{ buffer: 0, byteLength: 36 }],
	buffers: [{ byteLength: 36, uri: DATA_URI }],
	...change,
});

/** The JSON and the binary part of a packed .glb. */
function unpack(glb: ArrayBuffer): { json: Json; bin: Uint8Array } {
	const view = new DataView(glb);
	const length = view.getUint32(12, true);
	const at = 20 + length;
	return { json: JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, length))) as Json, bin: at < glb.byteLength ? new Uint8Array(glb, at + 8) : new Uint8Array() };
}

const refuse = (value: unknown, message: RegExp): void => {
	expect(() => prepareGltf(bytes(value), "gltf")).toThrow(ModelError);
	expect(() => prepareGltf(bytes(value), "gltf")).toThrow(message);
};

describe("model file kinds", () => {
	it("goes by the extension", () => {
		expect(["a.glb", "b/C.GLTF", "d.stl", "e.obj"].map(modelFormatForPath)).toEqual(["glb", "gltf", "stl", "obj"]);
		expect(modelFormatForPath("a.glb.exe")).toBeNull();
		expect(modelFormatForPath("glb")).toBeNull();
	});
});

describe("prepareGltf", () => {
	it("packs embedded buffers into one .glb with no addresses left", () => {
		const { json, bin } = unpack(prepareGltf(bytes(gltf()), "gltf"));
		expect(json["buffers"]).toEqual([{ byteLength: 36 }]);
		expect([...bin]).toEqual([...TRIANGLE]);
	});

	it("takes its own output again", () => {
		const once = prepareGltf(bytes(gltf()), "gltf");
		expect(unpack(prepareGltf(new Uint8Array(once), "glb"))).toEqual(unpack(once));
	});

	it("moves the views of a second buffer behind the first, on a multiple of 4", () => {
		const second = `data:application/octet-stream;base64,${base64(new Uint8Array([9, 8, 7]))}`;
		const { json, bin } = unpack(
			prepareGltf(bytes(gltf({ buffers: [{ byteLength: 3, uri: second }, { byteLength: 36, uri: DATA_URI }], bufferViews: [{ buffer: 1, byteLength: 36 }, { buffer: 0, byteOffset: 1, byteLength: 2 }] })), "gltf"),
		);
		expect(json["bufferViews"]).toEqual([
			{ buffer: 0, byteOffset: 4, byteLength: 36 },
			{ buffer: 0, byteOffset: 1, byteLength: 2 },
		]);
		expect([...bin.subarray(4, 40)]).toEqual([...TRIANGLE]);
	});

	it("refuses every address outside the file", () => {
		for (const uri of ["https://evil.example/a.bin", "//host/share/a.bin", "file:///C:/Windows/win.ini", "../../secret.bin", "a.bin", "C:\\a.bin", "blob:x", "", 5]) {
			refuse(gltf({ buffers: [{ byteLength: 36, uri }] }), /points to another file/);
			refuse(gltf({ images: [{ uri, mimeType: "image/png" }] }), /points to another file/);
		}
	});

	it("also finds an address inside an extension, however deep", () => {
		refuse(gltf({ extensions: { SOME_ext: { a: [{ b: { uri: "https://evil.example" } }] } } }), /points to another file/);
		refuse(gltf({ materials: [{ extensions: { X: { uri: DATA_URI } } }] }), /points to another file/);
	});

	it("refuses a buffer that names no data at all", () => {
		refuse(gltf({ buffers: [{ byteLength: 36 }] }), /points to another file/);
	});

	it("drops extras and animations", () => {
		const { json } = unpack(prepareGltf(bytes(gltf({ extras: { uri: "x" }, nodes: [{ mesh: 0, extras: { a: 1 } }], animations: [{}] })), "gltf"));
		expect(JSON.stringify(json)).not.toMatch(/extras|animations/);
	});

	it("refuses counts far beyond the data", () => {
		refuse(gltf({ accessors: [{ componentType: 5126, count: 1e9, type: "VEC3" }] }), /too big/);
		for (const count of [-1, 1.5, "3", null, 1e300]) refuse(gltf({ accessors: [{ componentType: 5126, count, type: "VEC3" }] }), /damaged/);
		refuse(gltf({ accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "__proto__" }] }), /damaged/);
	});

	it("counts a mesh once for every place it is used", () => {
		const count = 300_000;
		const nodes = Array.from({ length: Math.ceil((MODEL_LIMITS.triangles * 3) / count) + 1 }, () => ({ mesh: 0 }));
		refuse(gltf({ nodes, accessors: [{ componentType: 5126, count, type: "VEC3" }] }), /too big/);
	});

	it("refuses nodes that loop or are shared", () => {
		refuse(gltf({ nodes: [{ children: [1] }, { children: [0] }] }), /damaged/);
		refuse(gltf({ nodes: [{ children: [0] }] }), /damaged/);
		refuse(gltf({ nodes: [{ children: [1, 2] }, { children: [2] }, {}] }), /damaged/);
		refuse(gltf({ nodes: [{ children: [7] }] }), /damaged/);
		refuse(gltf({ nodes: Array.from({ length: MODEL_LIMITS.nodes + 1 }, () => ({})) }), /too many parts/);
	});

	it("refuses views past the end of their buffer", () => {
		refuse(gltf({ bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: 36 }] }), /damaged/);
		refuse(gltf({ bufferViews: [{ buffer: 3, byteLength: 1 }] }), /damaged/);
		refuse(gltf({ buffers: [{ byteLength: 999, uri: DATA_URI }] }), /cut short/);
	});

	it("names what it cannot open", () => {
		refuse(gltf({ extensionsRequired: ["KHR_draco_mesh_compression"] }), /compressed/);
		refuse(gltf({ nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: {} } }] }), /instancing/);
		refuse(gltf({ images: [{ uri: "data:image/svg+xml;base64,PHN2Zy8+" }] }), /picture type/);
		refuse(gltf({ asset: { version: "1.0" } }), /glTF 2\.0/);
	});

	it("refuses what is not a model, without crashing", () => {
		for (const value of ["", "x", "null", "[]", "{}", '{"asset":null}', JSON.stringify(gltf({ nodes: 5 })), JSON.stringify(gltf({ meshes: [null] }))]) expect(() => prepareGltf(bytes(value), "gltf"), value).toThrow(ModelError);
		expect(() => prepareGltf(bytes("not a glb at all, really"), "glb")).toThrow(ModelError);
		const whole = new Uint8Array(prepareGltf(bytes(gltf()), "gltf"));
		expect(() => prepareGltf(whole.subarray(0, whole.length - 8), "glb")).toThrow(/cut short/);
		const lying = whole.slice();
		new DataView(lying.buffer).setUint32(12, 0xffffffff, true);
		expect(() => prepareGltf(lying, "glb")).toThrow(ModelError);
	});

	it("a __proto__ key does not pollute or stand in for a value", () => {
		const text = JSON.stringify(gltf()).replace('"asset":', '"__proto__":{"polluted":1,"asset":{"version":"2.0"}},"was":');
		expect(() => prepareGltf(bytes(text), "gltf")).toThrow(ModelError);
		expect(({} as Json)["polluted"]).toBeUndefined();
	});

	it("survives very deep nesting", () => {
		const deep = `{"asset":{"version":"2.0"},"x":${"[".repeat(5000)}{"uri":"https://a"}${"]".repeat(5000)}}`;
		expect(() => prepareGltf(bytes(deep), "gltf")).toThrow(/points to another file/);
	});
});

describe("readStl", () => {
	const binary = (claimed: number, real: number): Uint8Array => {
		const data = new Uint8Array(84 + real * 50);
		new DataView(data.buffer).setUint32(80, claimed, true);
		return data;
	};
	it("takes binary and text files", () => {
		expect(() => readStl(binary(2, 2))).not.toThrow();
		expect(() => readStl(bytes("solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a"))).not.toThrow();
	});
	it("refuses a triangle count the file does not have", () => {
		expect(() => readStl(binary(0xffffffff, 1))).toThrow(ModelError);
		expect(() => readStl(binary(0, 0))).toThrow(/empty/);
		expect(() => readStl(bytes("hello"))).toThrow(ModelError);
	});
});

describe("readObj", () => {
	it("tells the user about a material file and does not open it", () => {
		expect(readObj(bytes("mtllib \\\\host\\share\\x.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3")).notice).toMatch(/another file \(\\\\host/);
		expect(readObj(bytes("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3")).notice).toBeNull();
	});
	it("refuses what is not an obj", () => {
		expect(() => readObj(bytes("hello"))).toThrow(ModelError);
		expect(() => readObj(new Uint8Array([118, 32, 0, 10]))).toThrow(ModelError);
	});
});
