import { describe, expect, test } from "vitest";
import {
	detectLanguage,
	espeakLanguage,
	KOKORO_AUTO,
	KOKORO_VOICES,
	kokoroLanguage,
	kokoroVoiceOptions,
	resolveKokoroVoice,
} from "./kokoro-voices.ts";

describe("Kokoro voices", () => {
	test("Italian and French voices are there, next to the English ones", () => {
		expect(KOKORO_VOICES).toEqual(expect.arrayContaining(["if_sara", "im_nicola", "ff_siwis", "af_heart", "bm_george"]));
		expect(KOKORO_VOICES).toHaveLength(31);
	});

	test("each voice's language comes from its name", () => {
		expect(kokoroLanguage("af_heart")).toBe("en-us");
		expect(kokoroLanguage("bm_george")).toBe("en-gb");
		expect(kokoroLanguage("if_sara")).toBe("it");
		expect(kokoroLanguage("im_nicola")).toBe("it");
		expect(kokoroLanguage("ff_siwis")).toBe("fr");
		expect(kokoroLanguage("jf_alpha")).toBeNull();
		expect(kokoroLanguage(KOKORO_AUTO)).toBeNull();
	});

	test("only Italian and French voices go through eSpeak, in their language", () => {
		expect(espeakLanguage("if_sara")).toBe("it");
		expect(espeakLanguage("ff_siwis")).toBe("fr");
		expect(espeakLanguage("af_heart")).toBeNull();
		expect(espeakLanguage("bf_emma")).toBeNull();
	});
});

describe("kokoroVoiceOptions", () => {
	const options = kokoroVoiceOptions();
	test("Auto first, then English US, English UK, Italiano, Français", () => {
		expect(options[0]).toMatchObject({ id: KOKORO_AUTO, group: "Auto" });
		const groups = [...new Set(options.map((o) => o.group))];
		expect(groups).toEqual(["Auto", "English (US)", "English (UK)", "Italiano", "Français"]);
		expect(options.filter((o) => o.group === "Italiano").map((o) => o.id)).toEqual(["if_sara", "im_nicola"]);
		expect(options.filter((o) => o.group === "Français").map((o) => o.id)).toEqual(["ff_siwis"]);
	});

	test("every voice is listed once, best grade first, with its grade", () => {
		expect(options.slice(1).map((o) => o.id).toSorted()).toEqual([...KOKORO_VOICES].toSorted());
		const us = options.filter((o) => o.group === "English (US)");
		expect(us[0]).toMatchObject({ id: "af_heart", label: "Heart · female · grade A" });
		expect(us[1]?.id).toBe("af_bella");
		expect(us.at(-1)?.id).toBe("am_adam");
		expect(options.find((o) => o.id === "ff_siwis")?.label).toBe("Siwis · female · grade B-");
		expect(options.find((o) => o.id === "im_nicola")?.label).toBe("Nicola · male · grade C");
	});
});

describe("detectLanguage", () => {
	test("tells the three apart from ordinary sentences", () => {
		expect(detectLanguage("The build is green and the tests pass.")).toBe("en");
		expect(detectLanguage("Ho aggiornato il file e anche la configurazione, perché non funzionava.")).toBe("it");
		expect(detectLanguage("C'est fait : j'ai mis à jour le fichier et les tests sont verts.")).toBe("fr");
		expect(detectLanguage("Ciao!")).toBe("it");
		expect(detectLanguage("Bonjour !")).toBe("fr");
		expect(detectLanguage("Perché è così?")).toBe("it");
	});

	test("too short or too mixed to tell is null", () => {
		expect(detectLanguage("OK.")).toBeNull();
		expect(detectLanguage("TeezOS 1.0.15")).toBeNull();
		expect(detectLanguage("la")).toBeNull();
	});
});

describe("resolveKokoroVoice", () => {
	test("a picked voice is used as it is", () => {
		expect(resolveKokoroVoice("bm_george", "Ciao, come stai?", null).voice).toBe("bm_george");
	});

	test("Auto follows the sentence's language, and keeps the last one when it cannot tell", () => {
		const first = resolveKokoroVoice(KOKORO_AUTO, "Ecco il riepilogo della giornata.", null);
		expect(first).toEqual({ voice: "if_sara", language: "it" });
		expect(resolveKokoroVoice(KOKORO_AUTO, "OK.", first.language).voice).toBe("if_sara");
		expect(resolveKokoroVoice(KOKORO_AUTO, "Voici le résumé de la journée, avec les tests.", first.language).voice).toBe("ff_siwis");
		expect(resolveKokoroVoice(KOKORO_AUTO, "Here is what changed in the build.", "fr").voice).toBe("af_heart");
		expect(resolveKokoroVoice(KOKORO_AUTO, "OK.", null)).toEqual({ voice: "af_heart", language: null });
	});
});
