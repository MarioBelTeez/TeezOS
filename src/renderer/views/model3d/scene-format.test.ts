import { describe, expect, it } from "vitest";
import { SCENE_LIMITS, parseScene, type SceneResult, type SolidPart } from "./scene-format.ts";

const parse = (value: unknown): SceneResult => parseScene(JSON.stringify(value));
const errorsOf = (value: unknown): readonly string[] => {
	const result = typeof value === "string" ? parseScene(value) : parse(value);
	return result.ok ? [] : result.errors;
};
const box = { shape: "box", size: [1, 2, 3] };

describe("scene3d: what it accepts", () => {
	it("fills in everything but shape and size", () => {
		const result = parse({ name: " My \n scene ", parts: [box] });
		expect(result).toEqual({
			ok: true,
			scene: {
				name: "My scene",
				partCount: 1,
				parts: [
					{
						kind: "solid",
						name: "",
						position: [0, 0, 0],
						rotation: [0, 0, 0],
						scale: [1, 1, 1],
						look: { color: "#a3a8b0", metalness: 0, roughness: 0.6, opacity: 1 },
						geometry: { shape: "box", size: [1, 2, 3] },
					},
				],
			},
		});
	});

	it("takes every shape", () => {
		const result = parse({
			parts: [
				box,
				{ shape: "sphere", size: 2 },
				{ shape: "Cylinder", size: [1, 1, 1], top: 0.5 },
				{ shape: "cone", size: [1, 1, 1] },
				{ shape: "torus", size: [2, 0.5, 2] },
				{ shape: "plane", size: [4, 3] },
				{ shape: "plane", size: [4, 0, 3] },
				{ shape: "extrude", outline: [[0, 0], [2, 0], [0, 2]], holes: [[[0.2, 0.2], [0.5, 0.2], [0.2, 0.5]]], depth: 0.2 },
				{ shape: "lathe", profile: [[0, 0], [1, 0], [0.5, 2]] },
				{ shape: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] },
				{ parts: [box, { shape: "group", parts: [box] }] },
			],
		});
		expect(result.ok && result.scene.partCount).toBe(14);
		if (!result.ok) return;
		const solid = (i: number): SolidPart["geometry"] => (result.scene.parts[i] as SolidPart).geometry;
		expect(solid(1)).toEqual({ shape: "sphere", size: [2, 2, 2] });
		expect(solid(5)).toEqual({ shape: "plane", size: [4, 1, 3] });
		expect(solid(6)).toEqual({ shape: "plane", size: [4, 1, 3] });
		expect(solid(9)).toMatchObject({ faces: [[0, 1, 2], [0, 2, 3]] });
	});

	it("reads colours as hex, short hex and plain words, in either spelling of the key", () => {
		const result = parse({ parts: [{ ...box, color: "#ABC" }, { ...box, colour: "Dark Blue" }, { ...box, color: "#c0392b" }] });
		expect(result.ok && result.scene.parts.map((p) => (p as SolidPart).look.color)).toEqual(["#aabbcc", "#0b1f7a", "#c0392b"]);
	});

	it("ignores keys it does not know", () => {
		expect(parse({ units: "m", script: "alert(1)", parts: [{ ...box, onclick: "x", material: { url: "http://x" } }] }).ok).toBe(true);
	});
});

describe("scene3d: messages a model can act on", () => {
	it("names the part and what was expected", () => {
		expect(errorsOf({ parts: [box, box, box, { shape: "box", size: [1, 2] }] })).toEqual(["parts[3].size: expected 3 numbers, got a list of 2"]);
		expect(errorsOf({ parts: [{ parts: [box, { ...box, position: [0, "1", 0] }] }] })).toEqual(['parts[0].parts[1].position[1]: expected a number from -10000 to 10000, got "1"']);
		expect(errorsOf({ parts: [{ shape: "cube", size: 1 }] })[0]).toMatch(/^parts\[0\]\.shape: expected one of box, sphere.*got "cube"$/);
		expect(errorsOf({ parts: [{ ...box, color: "url(http://x)" }] })[0]).toMatch(/^parts\[0\]\.color: expected a colour/);
		expect(errorsOf({ parts: [{ shape: "sphere" }] })[0]).toMatch(/^parts\[0\]\.size: missing/);
		expect(errorsOf({ parts: [{ shape: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 3]] }] })).toEqual(["parts[0].faces[0][2]: expected a vertex number from 0 to 2, got 3"]);
		expect(errorsOf({ parts: [{ shape: "torus", size: [1, 1, 1] }] })[0]).toMatch(/thickness/);
		expect(errorsOf({ parts: [{ shape: "lathe", profile: [[-1, 0], [1, 1]] }] })[0]).toMatch(/profile\[0\]\[0\]/);
	});

	it("reports several mistakes at once, but not without end", () => {
		expect(errorsOf({ parts: [{ ...box, metalness: 2 }, { ...box, opacity: -1 }] })).toHaveLength(2);
		expect(errorsOf({ parts: Array.from({ length: 500 }, () => ({ shape: "?" })) })).toHaveLength(SCENE_LIMITS.errors);
	});

	it("keeps what it quotes short and on one line", () => {
		const [error] = errorsOf({ parts: [{ shape: `x\n${"y".repeat(9000)}` }] });
		expect(error!.length).toBeLessThan(200);
		expect(error).not.toContain("\n");
	});

	it("says when it is not JSON, or not a scene", () => {
		expect(errorsOf("{ parts: [ }")[0]).toMatch(/not valid JSON/);
		expect(errorsOf('{"parts":[{"shape":"box","size":[NaN,1,1]}]}')[0]).toMatch(/not valid JSON/);
		for (const text of ["null", "[]", "3", '"x"', "{}", '{"parts":{}}', '{"parts":[]}', '{"parts":[null]}', '{"parts":[[]]}']) expect(errorsOf(text), text).toHaveLength(1);
	});
});

describe("scene3d: hostile input", () => {
	it("refuses numbers that overflow to Infinity", () => {
		expect(errorsOf('{"parts":[{"shape":"box","size":[1e999,1,1]}]}')).toEqual(["parts[0].size[0]: expected a number from 0.0001 to 10000, got Infinity"]);
		expect(errorsOf('{"parts":[{"shape":"box","size":1,"rotation":[0,-1e999,0]}]}')[0]).toMatch(/rotation\[1\]/);
	});

	it("refuses zero, negative and huge sizes", () => {
		for (const size of [0, -1, 1e9, [1, 0, 1], [1, 1, 20_000]]) expect(errorsOf({ parts: [{ shape: "box", size }] })).toHaveLength(1);
	});

	it("a __proto__ key neither pollutes nor supplies values", () => {
		const result = parseScene('{"parts":[{"__proto__":{"shape":"box","size":[1,1,1]},"name":"x"}],"__proto__":{"polluted":true}}');
		expect(result.ok).toBe(false);
		expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
		expect(errorsOf('{"__proto__":{"parts":[{"shape":"box","size":1}]}}')).toHaveLength(1);
		expect(errorsOf({ parts: [{ shape: "constructor", size: 1 }] })).toHaveLength(1);
		expect(errorsOf({ parts: [{ ...box, color: "constructor" }] })).toHaveLength(1);
	});

	it("limits parts over the whole scene, nested ones included", () => {
		const { parts } = SCENE_LIMITS;
		expect(parse({ parts: Array.from({ length: parts }, () => box) }).ok).toBe(true);
		expect(errorsOf({ parts: Array.from({ length: parts + 1 }, () => box) })[0]).toMatch(/too many parts/);
		const groups = Array.from({ length: 50 }, () => ({ parts: Array.from({ length: 50 }, () => box) }));
		expect(errorsOf({ parts: groups })[0]).toMatch(/too many parts/);
	});

	it("limits nesting", () => {
		const nest = (levels: number): unknown => {
			let part: unknown = box;
			for (let i = 0; i < levels; i++) part = { parts: [part] };
			return { parts: [part] };
		};
		expect(parse(nest(SCENE_LIMITS.depth)).ok).toBe(true);
		expect(errorsOf(nest(SCENE_LIMITS.depth + 1))[0]).toMatch(/nested too deep/);
		const deep = `{"parts":[${'{"parts":['.repeat(50_000)}${"]}".repeat(50_000)}]}`;
		expect(parseScene(deep).ok).toBe(false);
	});

	it("limits mesh and outline data", () => {
		const vertices = Array.from({ length: SCENE_LIMITS.vertices + 1 }, () => [0, 0, 0]);
		expect(errorsOf({ parts: [{ shape: "mesh", vertices, faces: [[0, 1, 2]] }] })[0]).toMatch(/too many vertices/);
		const faces = Array.from({ length: SCENE_LIMITS.faces / 2 }, () => [0, 1, 2]);
		const mesh = { shape: "mesh", vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces };
		const text = JSON.stringify({ parts: [mesh, mesh, mesh] });
		expect(parseScene(text).ok).toBe(false);
		const profile = Array.from({ length: SCENE_LIMITS.points }, (_, i) => [1, i]);
		expect(errorsOf({ parts: [{ shape: "lathe", profile: [...profile, [1, 1]] }] })[0]).toMatch(/2 to 512 points/);
		expect(errorsOf({ parts: Array.from({ length: 20 }, () => ({ shape: "lathe", profile })) })[0]).toMatch(/too many outline points/);
	});

	it("limits scales that multiply through groups", () => {
		const grow = { parts: [{ scale: 1000, parts: [{ scale: 1000, parts: [{ scale: 2, ...box }] }] }] };
		expect(errorsOf(grow)[0]).toMatch(/scale/);
		// Shrinking one way while growing the other is caught as well.
		const mixed = { parts: [{ scale: [1000, 0.001, 1], parts: [{ scale: [1, 0.001, 1], parts: [{ scale: [1, 0.5, 1], ...box }] }] }] };
		expect(errorsOf(mixed)[0]).toMatch(/scale/);
	});

	it("refuses a text that is too long before reading it", () => {
		expect(errorsOf(" ".repeat(SCENE_LIMITS.chars + 1))[0]).toMatch(/too long/);
	});
});
