import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { STARTUP_ANIMATION_IDS } from "../../shared/startup-experience.ts";

const read = (...path: string[]): string => readFileSync(join(import.meta.dirname, ...path), "utf-8").replaceAll("\r\n", "\n");

// The picture follows the cues at once; the sound only after `npx electron scripts/startup-lab.mjs --sound --animation <name>`.
test.each(STARTUP_ANIMATION_IDS)("%s's sound was made from its present code", (id) => {
	const source = [read("synth.ts"), read("scenes", id, "cues.ts"), read("scenes", id, "sound.ts")].join("");
	const mark = createHash("sha256").update(source).digest("hex").slice(0, 16);
	expect(readFileSync(join(import.meta.dirname, "scenes", id, "sound.ogg"), "latin1").includes(`made_from=${mark}`)).toBe(true);
});
