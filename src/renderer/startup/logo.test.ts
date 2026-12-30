import { expect, test } from "vitest";
import { LOGO_FACETS } from "./logo-data.ts";
import { LOGO_DEPTH, LOGO_PIECES, logoBody, logoFaces } from "./logo.ts";
import { logoSvg } from "./still.ts";

test("every face looks at the viewer, belongs to a piece and has the artwork's size", () => {
	const faces = logoFaces();
	const position = faces.getAttribute("position");
	const normal = faces.getAttribute("normal");
	const piece = faces.getAttribute("piece");
	const pieces = new Set<number>();
	for (let i = 0; i < position.count; i++) {
		expect(normal.getZ(i)).toBeGreaterThan(0);
		pieces.add(piece.getX(i));
	}
	expect([...pieces].sort((a, b) => a - b)).toEqual(Array.from({ length: LOGO_PIECES }, (_, i) => i));
	faces.computeBoundingBox();
	const { min, max } = faces.boundingBox!;
	expect(max.y - min.y).toBeCloseTo(9.245, 1);
	expect(min.z).toBeGreaterThanOrEqual(0);
});

test("the body stays behind the faces", () => {
	const body = logoBody();
	body.computeBoundingBox();
	const { min, max } = body.boundingBox!;
	expect(max.z).toBeLessThan(0);
	expect(min.z).toBeCloseTo(-LOGO_DEPTH, 5);
	expect(max.y - min.y).toBeCloseTo(9.605, 1);
	expect([...body.getAttribute("position").array].every(Number.isFinite)).toBe(true);
});

test("the still logo draws every face", () => {
	const svg = logoSvg();
	expect(svg.match(/<linearGradient /g)).toHaveLength(LOGO_FACETS.length);
	expect(svg).not.toMatch(/NaN|undefined/);
});
