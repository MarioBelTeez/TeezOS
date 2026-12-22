// Extracts eSpeak NG's compiled Italian and French dictionaries into
// resources/espeak-ng/ from @echogarden/espeak-ng-emscripten@0.3.5 (GPL-3.0),
// and checks them against the vetted hashes. The Kokoro worker's phonemizer
// reads them (see scripts/vite-espeak-languages.ts). Run: node scripts/espeak-dicts.mjs
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PACKAGE = "@echogarden/espeak-ng-emscripten@0.3.5";
const WANTED = {
	it_dict: "7ce5b6b4e2ee251516708584267a413a3c02b2fa07cb527a2eb421fbbb3b12cf",
	fr_dict: "e399ab924c4d10beef1fc310b30ea56e4ddfd8b4b64b8ed978e9c65394d49b2d",
};

const out = join(import.meta.dirname, "..", "resources", "espeak-ng");
const work = mkdtempSync(join(tmpdir(), "espeak-dicts-"));
try {
	execSync(`npm pack ${PACKAGE} --silent`, { cwd: work, stdio: ["ignore", "ignore", "inherit"] });
	const tgz = readdirSync(work).find((f) => f.endsWith(".tgz"));
	if (!tgz) throw new Error(`npm pack ${PACKAGE} produced nothing.`);
	execFileSync("tar", ["-xzf", tgz], { cwd: work });
	// The package is an Emscripten file package: espeak-ng.js lists where each file sits in espeak-ng.data.
	const index = readFileSync(join(work, "package", "espeak-ng.js"), "utf8");
	const data = readFileSync(join(work, "package", "espeak-ng.data"));
	mkdirSync(out, { recursive: true });
	for (const [name, sha] of Object.entries(WANTED)) {
		const entry = new RegExp(`filename:"/usr/share/espeak-ng-data/${name}",start:(\\d+),end:(\\d+)`).exec(index);
		if (!entry) throw new Error(`${name} is not in ${PACKAGE}.`);
		const bytes = data.subarray(Number(entry[1]), Number(entry[2]));
		const got = createHash("sha256").update(bytes).digest("hex");
		if (got !== sha) throw new Error(`${name} from ${PACKAGE} has sha256 ${got}, not the vetted ${sha}.`);
		writeFileSync(join(out, name), bytes);
		console.log(`${name}: ${bytes.length} bytes, sha256 ${got}`);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}
