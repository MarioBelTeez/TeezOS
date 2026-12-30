import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { STARTUP_ANIMATION_IDS } from "../../shared/startup-experience.ts";

const scenes = join(import.meta.dirname, "scenes");
const recipes = join(import.meta.dirname, "../../../scripts/startup-sounds");
const read = (...path: string[]): string => readFileSync(join(...path), "utf-8").replaceAll("\r\n", "\n");

// The picture follows the cues at once; the sound only after `make.py <name> --ship` (scripts/startup-sounds/README.md).
test.each(STARTUP_ANIMATION_IDS)("%s's sound was made from its present recipe and cues", (id) => {
	const source = [read(recipes, "desk.py"), read(recipes, `${id}.py`), read(scenes, id, "cues.ts")].join("");
	const mark = createHash("sha256").update(source).digest("hex").slice(0, 16);
	expect(readFileSync(join(scenes, id, "sound.ogg"), "latin1").includes(`made_from=${mark}`)).toBe(true);
});
