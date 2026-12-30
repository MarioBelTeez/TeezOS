// Renders one cue of TeezOS's own interface sounds (`uisfx`) to raw 32-bit stereo at 48 kHz.
// It is loaded from the working folder, not from the repo.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { createRecipe, renderRecipe } = await import(pathToFileURL(resolve("uisfx/node_modules/uisfx/dist/index.js")).href);
const [out, pack, cue, patch] = process.argv.slice(2);
const sound = renderRecipe({ ...createRecipe(pack, cue), ...JSON.parse(patch) }, 48_000);
const both = new Float32Array(sound.left.length * 2);
for (let i = 0; i < sound.left.length; i++) {
	both[i * 2] = sound.left[i];
	both[i * 2 + 1] = sound.right[i];
}
writeFileSync(out, both);
