import { describe, expect, test } from "vitest";
import { chooseEngine, DEFAULT_VOICE, isElevenKey, normalizeVoice } from "./voice.ts";
import { normalizeModules } from "./modules.ts";

describe("normalizeVoice", () => {
	test("defaults: system voice, replies not spoken, long replies summarized", () => {
		expect(normalizeVoice(undefined)).toEqual(DEFAULT_VOICE);
		expect(normalizeModules({}, []).chat.voice).toEqual(DEFAULT_VOICE);
	});

	test("bad values fall back, good ones are kept", () => {
		const v = normalizeVoice({ engine: "skynet", rate: 9, elevenVoiceId: "../x", kokoroVoice: "bm_george", speakReplies: true });
		expect(v.engine).toBe("system");
		expect(v.rate).toBe(1.5);
		expect(v.elevenVoiceId).toBe(DEFAULT_VOICE.elevenVoiceId);
		expect(v.kokoroVoice).toBe("bm_george");
		expect(v.speakReplies).toBe(true);
	});

	test("Kokoro's voice: Auto by default, a saved pick (Italian or French too) kept", () => {
		expect(DEFAULT_VOICE.kokoroVoice).toBe("auto");
		expect(normalizeVoice({ kokoroVoice: "auto" }).kokoroVoice).toBe("auto");
		expect(normalizeVoice({ kokoroVoice: "af_heart" }).kokoroVoice).toBe("af_heart");
		expect(normalizeVoice({ kokoroVoice: "if_sara" }).kokoroVoice).toBe("if_sara");
		expect(normalizeVoice({ kokoroVoice: "ff_siwis" }).kokoroVoice).toBe("ff_siwis");
		expect(normalizeVoice({ kokoroVoice: "../voices" }).kokoroVoice).toBe("auto");
	});
});

describe("chooseEngine", () => {
	const status = { groq: true, elevenlabs: false, kokoro: "missing" as const, kokoroVariant: null };
	test("the picked engine when it can work", () => {
		expect(chooseEngine("system", status)).toEqual({ engine: "system", notice: null });
		expect(chooseEngine("elevenlabs", { ...status, elevenlabs: true })).toEqual({ engine: "elevenlabs", notice: null });
		expect(chooseEngine("kokoro", { ...status, kokoro: "ready" })).toEqual({ engine: "kokoro", notice: null });
	});

	test("otherwise the system voice, saying why", () => {
		expect(chooseEngine("elevenlabs", status)).toMatchObject({ engine: "system", notice: expect.stringContaining("needs a key") });
		expect(chooseEngine("kokoro", status)).toMatchObject({ engine: "system", notice: expect.stringContaining("not downloaded") });
		expect(chooseEngine("kokoro", { ...status, kokoro: "downloading" })).toMatchObject({ engine: "system", notice: expect.stringContaining("downloading") });
	});
});

describe("isElevenKey", () => {
	test("printable, no spaces, sensible length", () => {
		expect(isElevenKey("sk_0123456789abcdef0123456789abcdef")).toBe(true);
		expect(isElevenKey("sk_ 0123456789abcdef0123")).toBe(false);
		expect(isElevenKey("short")).toBe(false);
	});
});
