import { describe, expect, test } from "vitest";
import { KOKORO_AUTO, KOKORO_VOICES, kokoroPacks, kokoroVoicesFor } from "./kokoro-voices.ts";

describe("kokoroVoicesFor", () => {
	test("Auto needs its three voices, one per language; a picked voice only itself", () => {
		expect(kokoroVoicesFor(KOKORO_AUTO)).toEqual(["af_heart", "if_sara", "ff_siwis"]);
		expect(kokoroVoicesFor("bm_george")).toEqual(["bm_george"]);
		expect(kokoroVoicesFor("nonsense")).toEqual(["af_heart", "if_sara", "ff_siwis"]);
	});
});

describe("kokoroPacks", () => {
	test("one pack per language, English with its US and UK voices, every voice in exactly one", () => {
		const packs = kokoroPacks(new Set(), KOKORO_AUTO);
		expect(packs.map((p) => p.id)).toEqual(["en", "it", "fr"]);
		expect(packs.flatMap((p) => p.voices.map((v) => v.id)).toSorted()).toEqual([...KOKORO_VOICES].toSorted());
		expect(packs.find((p) => p.id === "en")?.voices.some((v) => v.id === "bm_george")).toBe(true);
	});

	test("what is downloaded, what Download all would fetch, what Remove all would delete", () => {
		const packs = kokoroPacks(new Set(["af_heart", "af_bella", "if_sara", "im_nicola"]), KOKORO_AUTO);
		const en = packs.find((p) => p.id === "en")!;
		expect(en.downloaded).toBe(2);
		expect(en.missing).not.toContain("af_heart");
		expect(en.missing).toContain("bm_george");
		// Heart is Auto's English voice: it stays while Auto is picked.
		expect(en.removable).toEqual(["af_bella"]);
		expect(en.voices.find((v) => v.id === "af_heart")).toMatchObject({ downloaded: true, inUse: true });
		const it = packs.find((p) => p.id === "it")!;
		expect(it).toMatchObject({ downloaded: 2, missing: [], removable: ["im_nicola"] });
		expect(packs.find((p) => p.id === "fr")).toMatchObject({ downloaded: 0, missing: ["ff_siwis"], removable: [] });
	});

	test("picking one voice frees Auto's others for removal", () => {
		const packs = kokoroPacks(new Set(["af_heart", "if_sara", "ff_siwis", "bm_george"]), "bm_george");
		expect(packs.flatMap((p) => p.removable)).toEqual(["af_heart", "if_sara", "ff_siwis"]);
	});
});
