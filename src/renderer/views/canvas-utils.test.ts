import { describe, expect, it } from "vitest";
import { buildSandboxedSrcDoc, canvasKindForPath, extractArtifactsFromMarkdown } from "./canvas-utils.ts";

describe("canvas-utils", () => {
	it("extracts svg and html code blocks from assistant markdown", () => {
		const md = [
			"Here is a wireframe:",
			"```svg",
			"<svg width='100' height='100'><rect width='100' height='100' fill='red'/></svg>",
			"```",
			"And a mockup:",
			"```html",
			"<div>Hello</div>",
			"```",
			"```ts",
			"const x = 1;",
			"```",
		].join("\n");

		const artifacts = extractArtifactsFromMarkdown(md, "m1");
		expect(artifacts).toHaveLength(2);
		expect(artifacts[0]?.kind).toBe("svg");
		expect(artifacts[0]?.title).toBe("Agent SVG #1");
		expect(artifacts[1]?.kind).toBe("html");
		expect(artifacts[1]?.title).toBe("Agent HTML #2");
	});

	it("maps workspace file extensions to canvas viewer kinds", () => {
		expect(canvasKindForPath("diagram.svg")).toBe("svg");
		expect(canvasKindForPath("mock/index.HTML")).toBe("html");
		expect(canvasKindForPath("README.md")).toBe("markdown");
		expect(canvasKindForPath("main.ts")).toBeNull();
	});

	it("collects scene3d blocks, but not one that is still being written", () => {
		const md = '```scene3d\n{"parts":[]}\n```\n```scene3d\n{"parts":[';
		expect(extractArtifactsFromMarkdown(md, "m1")).toEqual([{ id: "m1-scene3d-1", title: "Agent 3D #1", kind: "scene3d", content: '{"parts":[]}' }]);
		expect(extractArtifactsFromMarkdown("```scene3dx\n{}\n```")).toEqual([]);
	});

	it("tells 3D files and scenes from other files", () => {
		for (const file of ["a.glb", "b/c.GLTF", "d.stl", "e.obj"]) expect(canvasKindForPath(file)).toBe("model");
		expect(canvasKindForPath("lamp.scene3d.json")).toBe("scene3d");
		expect(canvasKindForPath("package.json")).toBeNull();
		expect(canvasKindForPath("glb")).toBeNull();
	});

	it("wraps SVG content cleanly for sandboxed iframe rendering", () => {
		const doc = buildSandboxedSrcDoc("svg", "<svg></svg>");
		expect(doc).toContain("<!doctype html>");
		expect(doc).toContain("<svg></svg>");
	});
});
