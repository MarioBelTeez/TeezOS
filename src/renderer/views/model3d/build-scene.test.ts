import { describe, expect, it } from "vitest";
import { Box3, Vector3 } from "three";
import { teezosContext } from "../../../shared/agent-context.ts";
import { extractArtifactsFromMarkdown } from "../canvas-utils.ts";
import { buildScene } from "./build-scene.ts";
import { loadModelFile, modelStats } from "./load-model.ts";
import { ModelError } from "./model-files.ts";
import { parseScene } from "./scene-format.ts";

const build = (...parts: unknown[]): ReturnType<typeof buildScene> => {
	const result = parseScene(JSON.stringify({ parts }));
	if (!result.ok) throw new Error(result.errors.join("; "));
	return buildScene(result.scene);
};
const sizeOf = (...parts: unknown[]): number[] => {
	const box = new Box3().setFromObject(build(...parts), true);
	return box.getSize(new Vector3()).toArray().map((n) => Math.round(n * 100) / 100);
};

describe("buildScene", () => {
	it("every sized shape fills the box it was given", () => {
		for (const shape of ["box", "sphere", "cylinder", "cone"]) expect(sizeOf({ shape, size: [1, 2, 3] }), shape).toEqual([1, 2, 3]);
		expect(sizeOf({ shape: "torus", size: [4, 0.5, 2] })).toEqual([4, 0.5, 2]);
		expect(sizeOf({ shape: "plane", size: [4, 3] })).toEqual([4, 0, 3]);
		expect(sizeOf({ shape: "extrude", outline: [[0, 0], [2, 0], [0, 1]], depth: 0.5 })).toEqual([2, 1, 0.5]);
		expect(sizeOf({ shape: "lathe", profile: [[1, 0], [0.5, 3]] })).toEqual([2, 3, 2]);
	});

	it("rotates in degrees, and groups carry their parts along", () => {
		expect(sizeOf({ shape: "box", size: [1, 2, 3], rotation: [0, 0, 90] })).toEqual([2, 1, 3]);
		const box = new Box3().setFromObject(build({ position: [10, 0, 0], scale: 2, parts: [{ shape: "box", size: 1, position: [1, 0, 0] }] }));
		expect(box.min.x).toBeCloseTo(11);
		expect(box.max.x).toBeCloseTo(13);
	});

	it("a hole takes its surface away", () => {
		const outline = [[0, 0], [3, 0], [3, 3], [0, 3]];
		const plain = modelStats(build({ shape: "extrude", outline, depth: 1 })).triangles;
		expect(modelStats(build({ shape: "extrude", outline, holes: [[[1, 1], [2, 1], [2, 2], [1, 2]]], depth: 1 })).triangles).toBeGreaterThan(plain);
	});

	it("stays under the triangle limit with the most parts and points allowed", () => {
		const spheres = Array.from({ length: 2000 }, () => ({ shape: "sphere", size: 1 }));
		expect(modelStats(build(...spheres)).triangles).toBeLessThan(1_000_000);
	});
});

describe("the example every chat is given", () => {
	it("is a scene that opens", () => {
		const context = teezosContext({ agent: "claude", vaultPath: null });
		const json = /\{"name".*?\]\}(?=\.)/.exec(context)?.[0] ?? "";
		const [artifact] = extractArtifactsFromMarkdown(`\`\`\`scene3d\n${json}\n\`\`\``);
		expect(artifact?.kind).toBe("scene3d");
		expect(parseScene(artifact!.content)).toMatchObject({ ok: true });
	});
});

describe("loadModelFile", () => {
	const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

	it("opens an .obj, and stands an .stl up", async () => {
		const obj = await loadModelFile(bytes("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"), "obj");
		expect(modelStats(obj.root).triangles).toBe(1);
		const stl = await loadModelFile(bytes("solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 0 5\nendloop\nendfacet\nendsolid a"), "stl");
		expect(new Box3().setFromObject(stl.root).max.y).toBeCloseTo(5);
	});

	it("refuses points that are not numbers, and files with nothing to see", async () => {
		await expect(loadModelFile(bytes("v nan 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"), "obj")).rejects.toThrow(ModelError);
		await expect(loadModelFile(bytes("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9"), "obj")).rejects.toThrow(ModelError);
		await expect(loadModelFile(bytes("v 0 0 0\n"), "obj")).rejects.toThrow(ModelError);
	});
});
