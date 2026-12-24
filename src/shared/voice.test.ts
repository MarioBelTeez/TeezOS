import { describe, expect, test } from "vitest";
import { chooseEngine, DEFAULT_VOICE, formatMegabytes, isElevenKey, kokoroDownloadBytes, normalizeVoice, voiceEntryPlan } from "./voice.ts";
import { normalizeModules } from "./modules.ts";

describe("normalizeVoice", () => {
	test("defaults: Kokoro, replies not spoken, long replies summarized, notice not seen yet", () => {
		expect(normalizeVoice(undefined)).toEqual(DEFAULT_VOICE);
		expect(normalizeModules({}, []).chat.voice).toEqual(DEFAULT_VOICE);
		expect(DEFAULT_VOICE.engine).toBe("kokoro");
		expect(DEFAULT_VOICE.engineChosen).toBe(false);
		expect(DEFAULT_VOICE.kokoroIntroSeen).toBe(false);
	});

	test("bad values fall back, good ones are kept", () => {
		const v = normalizeVoice({ engine: "skynet", rate: 9, elevenVoiceId: "../x", kokoroVoice: "bm_george", speakReplies: true });
		expect(v.engine).toBe("kokoro");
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

describe("normalizeVoice: Kokoro becomes the default (1.1.2)", () => {
	// What TeezOS 1.1.1 and older wrote for someone who never touched the engine.
	const old = { speakReplies: false, engine: "system", systemVoice: "", elevenVoiceId: "JBFqnCBsd6RMkjVDRZzb", kokoroVoice: "auto", rate: 1, summarizeLong: true };

	test("the old default (system voice, nothing picked) moves to Kokoro, keeping everything else", () => {
		const v = normalizeVoice({ ...old, speakReplies: true, rate: 1.2 });
		expect(v.engine).toBe("kokoro");
		expect(v.speakReplies).toBe(true);
		expect(v.rate).toBe(1.2);
		expect(v.engineChosen).toBe(false);
	});

	test("a system voice picked by name was a choice: kept", () => {
		expect(normalizeVoice({ ...old, systemVoice: "Microsoft Elsa - Italian (Italy)" }).engine).toBe("system");
	});

	test("the system engine picked in Settings since 1.1.2 is kept, on every later load", () => {
		const v = normalizeVoice({ ...old, engineChosen: true });
		expect(v.engine).toBe("system");
		expect(normalizeVoice(v).engine).toBe("system");
	});

	test("ElevenLabs and Kokoro were always picked by hand: kept", () => {
		expect(normalizeVoice({ ...old, engine: "elevenlabs" }).engine).toBe("elevenlabs");
		expect(normalizeVoice({ ...old, engine: "kokoro" }).engine).toBe("kokoro");
	});

	test("the notice, once dismissed, stays dismissed", () => {
		expect(normalizeVoice({ ...old, kokoroIntroSeen: true }).kokoroIntroSeen).toBe(true);
		expect(normalizeVoice(old).kokoroIntroSeen).toBe(false);
	});
});

describe("kokoroDownloadBytes", () => {
	test("the shared model plus only Auto's three voices: about 330 MB on a graphics card, 97 MB on the CPU", () => {
		expect(formatMegabytes(kokoroDownloadBytes("gpu"))).toBe("330 MB");
		expect(formatMegabytes(kokoroDownloadBytes("cpu"))).toBe("97 MB");
	});

	test("each extra voice is half a megabyte on top", () => {
		expect(kokoroDownloadBytes("cpu", 4) - kokoroDownloadBytes("cpu", 3)).toBe(522_240);
	});
});

describe("voiceEntryPlan", () => {
	test("first click with Kokoro: the notice, and the download when the model is not here", () => {
		expect(voiceEntryPlan({ engine: "kokoro", kokoroIntroSeen: false }, "missing")).toEqual({ showIntro: true, download: true });
		expect(voiceEntryPlan({ engine: "kokoro", kokoroIntroSeen: false }, "ready")).toEqual({ showIntro: true, download: false });
		expect(voiceEntryPlan({ engine: "kokoro", kokoroIntroSeen: false }, "downloading")).toEqual({ showIntro: true, download: false });
	});

	test("after the notice: only the download, when it is still missing", () => {
		expect(voiceEntryPlan({ engine: "kokoro", kokoroIntroSeen: true }, "missing")).toEqual({ showIntro: false, download: true });
		expect(voiceEntryPlan({ engine: "kokoro", kokoroIntroSeen: true }, "ready")).toEqual({ showIntro: false, download: false });
	});

	test("someone who picked ElevenLabs or the system voice is left alone", () => {
		expect(voiceEntryPlan({ engine: "system", kokoroIntroSeen: false }, "missing")).toEqual({ showIntro: false, download: false });
		expect(voiceEntryPlan({ engine: "elevenlabs", kokoroIntroSeen: false }, "missing")).toEqual({ showIntro: false, download: false });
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
