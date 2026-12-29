import { expect, test } from "vitest";
import { gainFor } from "./audio.ts";
import { ROOT, SIGNATURE, up } from "./synth.ts";

test("the volume goes from silence to full, never past it", () => {
	expect([gainFor(-5), gainFor(0), gainFor(100), gainFor(250)]).toEqual([0, 0, 1, 1]);
	expect(gainFor(35)).toBeGreaterThan(0.2);
	expect(gainFor(35)).toBeLessThan(0.3);
});

test("the four notes rise", () => {
	const notes = SIGNATURE.map((n) => up(ROOT, n.semitones));
	expect([...notes].sort((a, b) => a - b)).toEqual(notes);
	expect(SIGNATURE.every((n, i) => i === 0 || n.at > SIGNATURE[i - 1]!.at)).toBe(true);
});
