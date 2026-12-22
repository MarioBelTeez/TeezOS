import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/**
 * Teaches the `phonemizer` package (eSpeak NG in WebAssembly, used by the
 * Kokoro voice) Italian and French. phonemizer 1.2.1 ships eSpeak NG's full
 * phoneme tables and every language's voice file, but only the English
 * dictionary, and it refuses any language but English. This patch, applied
 * when the Kokoro worker is bundled:
 *
 * 1. lets `phonemize(text, "it" | "fr")` through, and
 * 2. writes `it_dict` and `fr_dict` into eSpeak's virtual file system next to
 *    `en_dict`, from `resources/espeak-ng/`.
 *
 * The two dictionaries are eSpeak NG's own (GPL-3.0, see THIRD-PARTY-NOTICES),
 * compiled and taken from `@echogarden/espeak-ng-emscripten@0.3.5`
 * (`node scripts/espeak-dicts.mjs` extracts them again). A dictionary stores
 * phoneme numbers, so it must match the phoneme table it is read with: the
 * `it` and `fr` tables (and `base`, `base1`, `base2` they build on) are
 * identical, phoneme for phoneme, in both builds, and so is `en_dict`.
 *
 * If phonemizer changes, the patterns below stop matching and the build fails
 * instead of shipping a Kokoro that silently reads Italian with English rules.
 */

export const ESPEAK_DICTS = {
	it_dict: "7ce5b6b4e2ee251516708584267a413a3c02b2fa07cb527a2eb421fbbb3b12cf",
	fr_dict: "e399ab924c4d10beef1fc310b30ea56e4ddfd8b4b64b8ed978e9c65394d49b2d",
} as const;

/** eSpeak language families let through, besides English. */
const LANGUAGES = ["en", "it", "fr"];

const ALLOWED = 'ke=["en"]';
const LOADED = '.onload();A.removeRunDependency("datafile_js/espeakng.worker.data")';
const MARK = "__teezEspeakDicts";

function once(code: string, needle: string): number {
	const at = code.indexOf(needle);
	if (at < 0 || code.indexOf(needle, at + 1) >= 0) throw new Error(`phonemizer changed: "${needle}" is not found exactly once; update scripts/vite-espeak-languages.ts.`);
	return at;
}

/** The dictionaries, checked against the hashes they were vetted with. */
export function readEspeakDicts(dir: string): Record<string, Uint8Array> {
	const out: Record<string, Uint8Array> = {};
	for (const [name, sha] of Object.entries(ESPEAK_DICTS)) {
		const bytes = readFileSync(join(dir, name));
		const got = createHash("sha256").update(bytes).digest("hex");
		if (got !== sha) throw new Error(`resources/espeak-ng/${name} is not the vetted file (sha256 ${got}).`);
		out[name] = bytes;
	}
	return out;
}

/** phonemizer's bundle with Italian and French added. Pure: tested on its own. */
export function patchPhonemizer(code: string, dicts: Readonly<Record<string, Uint8Array>>): string {
	if (code.includes(MARK)) return code;
	once(code, ALLOWED);
	once(code, LOADED);
	const entries = Object.entries(dicts).map(([name, bytes]) => `[${JSON.stringify(name)},${JSON.stringify(Buffer.from(bytes).toString("base64"))}]`);
	const prelude =
		`const ${MARK}=(M)=>{for(const[n,s]of[${entries.join(",")}]){const b=atob(s),u=new Uint8Array(b.length);` +
		`for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);M.FS_createDataFile("/usr/share/espeak-ng-data/"+n,null,u,!0,!0,!0)}};\n`;
	return (
		prelude +
		code
			.replace(ALLOWED, `ke=${JSON.stringify(LANGUAGES)}`)
			.replace(LOADED, `.onload();${MARK}(A);A.removeRunDependency("datafile_js/espeakng.worker.data")`)
	);
}

const isPhonemizer = (id: string): boolean => /[\\/]phonemizer[\\/]dist[\\/]phonemizer\.js$/.test(id.split("?")[0] ?? "");

const isKokoroWorker = (id: string): boolean => /[\\/]kokoro\.worker\.ts$/.test(id.split("?")[0] ?? "");

/**
 * The Vite plugin. In a build the phonemizer module itself is patched, and a
 * worker build that contains the Kokoro worker fails if it never was (with
 * `strict`); in a dev run the dependency is pre-bundled, so the pre-bundled
 * file is recognised by phonemizer's own code instead.
 */
export function espeakLanguages(root: string, { strict }: { readonly strict: boolean }): Plugin {
	const dicts = readEspeakDicts(join(root, "resources", "espeak-ng"));
	let patched = false;
	let kokoro = false;
	return {
		name: "teez-espeak-languages",
		enforce: "pre",
		transform(code, id) {
			if (isKokoroWorker(id)) kokoro = true;
			if (!isPhonemizer(id) && !(code.includes(ALLOWED) && code.includes(LOADED))) return null;
			patched = true;
			return { code: patchPhonemizer(code, dicts), map: null };
		},
		buildEnd(error) {
			if (!error && strict && kokoro && !patched) this.error("The Kokoro worker was built without Italian and French: phonemizer was never patched.");
		},
	};
}
