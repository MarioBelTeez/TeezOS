import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { patchPhonemizer, readEspeakDicts } from "../../../scripts/vite-espeak-languages.ts";
import { espeakToKokoro, kokoroPath, limitPeak, normalizeForEspeak, phonemizeForKokoro, splitPunctuation, type Phonemize } from "./kokoro-text.ts";

const root = join(import.meta.dirname, "..", "..", "..");

describe("kokoroPath", () => {
	test("English voices keep kokoro-js's path; Italian and French ones use eSpeak in their language", () => {
		expect(kokoroPath("af_heart")).toEqual({ kind: "english" });
		expect(kokoroPath("bm_george")).toEqual({ kind: "english" });
		expect(kokoroPath("if_sara")).toEqual({ kind: "espeak", language: "it" });
		expect(kokoroPath("im_nicola")).toEqual({ kind: "espeak", language: "it" });
		expect(kokoroPath("ff_siwis")).toEqual({ kind: "espeak", language: "fr" });
	});
});

describe("normalizeForEspeak", () => {
	test("quotes and spaces only: no English number or title rules", () => {
		expect(normalizeForEspeak("  L’ho detto:   «basta»  ")).toBe("L'ho detto: “basta”");
		expect(normalizeForEspeak("Dr. Rossi costa $5 nel 1990")).toBe("Dr. Rossi costa $5 nel 1990");
	});
});

describe("splitPunctuation", () => {
	test("punctuation is kept apart, numbers stay whole", () => {
		expect(splitPunctuation("Ciao, come stai?")).toEqual([
			{ punctuation: false, text: "Ciao" },
			{ punctuation: true, text: ", " },
			{ punctuation: false, text: "come stai" },
			{ punctuation: true, text: "?" },
		]);
		expect(splitPunctuation("Costa 3,5 euro, alle 15:30.")).toEqual([
			{ punctuation: false, text: "Costa 3,5 euro" },
			{ punctuation: true, text: ", " },
			{ punctuation: false, text: "alle 15:30" },
			{ punctuation: true, text: "." },
		]);
	});
});

describe("espeakToKokoro", () => {
	test("affricates and diphthongs become Kokoro's symbols; language flags and liaison marks go", () => {
		expect(espeakToKokoro("tʃˈao")).toBe("ʧˈao");
		expect(espeakToKokoro("pˈitsːa dʒˈallo dzˈio kˈaʊza")).toBe("pˈiʦːa ʤˈallo ʣˈio kˈWza");
		expect(espeakToKokoro("lə- (en)wˈiːkˈɛnd(fr)")).toBe("lə wˈiːkˈɛnd");
		expect(espeakToKokoro("le-z ɑ̃fˈɑ̃")).toBe("lez ɑ̃fˈɑ̃");
	});
});

describe("phonemizeForKokoro", () => {
	test("eSpeak gets the words in the voice's language; punctuation is put back between them", async () => {
		const asked: [string, string][] = [];
		const fake: Phonemize = async (text, language) => {
			asked.push([text, language]);
			return [text.toUpperCase()];
		};
		expect(await phonemizeForKokoro("Bonjour, ça va ?", "fr", fake)).toBe("BONJOUR, ÇA VA ?");
		expect(asked).toEqual([
			["Bonjour", "fr"],
			["ça va", "fr"],
		]);
	});
});

describe("phonemizer taught Italian and French (the build-time patch)", () => {
	const dir = mkdtempSync(join(tmpdir(), "teez-phonemizer-"));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	const original = readFileSync(join(root, "node_modules", "phonemizer", "dist", "phonemizer.js"), "utf8");

	test("refuses a phonemizer it does not recognise", () => {
		expect(() => patchPhonemizer(original.replace('ke=["en"]', 'ke=["en","de"]'), {})).toThrow(/phonemizer changed/);
	});

	test("eSpeak NG then reads Italian and French in their own language, and English as before", async () => {
		const file = join(dir, "phonemizer.mjs");
		writeFileSync(file, patchPhonemizer(original, readEspeakDicts(join(root, "resources", "espeak-ng"))));
		const { phonemize } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as { phonemize: Phonemize };
		const italian = await phonemizeForKokoro("Ciao, oggi la pizza è buonissima.", "it", phonemize);
		expect(italian).toBe("ʧˈao, ˈɔʤːɪ la pˈiʦːa e bʊonˈissima.");
		const french = await phonemizeForKokoro("Bonjour, je m'appelle Marie.", "fr", phonemize);
		expect(french).toBe("bɔ̃ʒˈuʁ, ʒə mapˈɛl maʁˈi.");
		// Numbers are read in the language: "tre virgola cinque".
		expect(await phonemizeForKokoro("3,5", "it", phonemize)).toBe("trˈe vˈirɡola ʧˈinkwe");
		expect(await phonemize("Hello", "en-us")).toEqual(["həlˈoʊ"]);
	}, 30_000);
});

describe("limitPeak", () => {
	test("a sentence over full scale is scaled down as a whole, keeping its shape", () => {
		const out = limitPeak(new Float32Array([0.5, -1.14, 0.2]));
		expect(Math.max(...Array.from(out, Math.abs))).toBeCloseTo(0.97, 5);
		expect(out[0]! / out[2]!).toBeCloseTo(2.5, 5);
	});
	test("a sentence under the ceiling is untouched", () => {
		const quiet = new Float32Array([0.1, -0.45, 0.3]);
		expect(Array.from(limitPeak(quiet))).toEqual(Array.from(new Float32Array([0.1, -0.45, 0.3])));
	});
});
