import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { KOKORO_BASE, KOKORO_FILES, KokoroModel, kokoroFiles, resolveKokoroFile, type KokoroProgress } from "./kokoro-model.ts";

const dirs: string[] = [];
const temp = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "kokoro-test-"));
	dirs.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("resolveKokoroFile", () => {
	const dir = join(tmpdir(), "k");
	test("serves the model's own files only", () => {
		expect(resolveKokoroFile(dir, "teez-voice://kokoro/onnx/model_quantized.onnx")).toBe(join(dir, "onnx", "model_quantized.onnx"));
		expect(resolveKokoroFile(dir, "teez-voice://kokoro/voices/af_heart.bin")).toBe(join(dir, "voices", "af_heart.bin"));
		expect(resolveKokoroFile(dir, "teez-voice://kokoro/../secrets.json")).toBeNull();
		expect(resolveKokoroFile(dir, "teez-voice://kokoro/%2e%2e/secrets.json")).toBeNull();
		expect(resolveKokoroFile(dir, "teez-voice://other/config.json")).toBeNull();
		expect(resolveKokoroFile(dir, "file:///C:/Windows/win.ini")).toBeNull();
		expect(resolveKokoroFile(dir, "not a url")).toBeNull();
	});

	test("the Italian and French voices are allowed; voices TeezOS does not use are not", () => {
		for (const id of ["if_sara", "im_nicola", "ff_siwis"]) {
			expect(KOKORO_FILES).toContain(`voices/${id}.bin`);
			expect(resolveKokoroFile(dir, `teez-voice://kokoro/voices/${id}.bin`)).toBe(join(dir, "voices", `${id}.bin`));
		}
		expect(resolveKokoroFile(dir, "teez-voice://kokoro/voices/jf_alpha.bin")).toBeNull();
	});
});

describe("kokoroFiles", () => {
	test("each build has its own model next to the shared tokenizer and voices", () => {
		expect(kokoroFiles("gpu")).toContain("onnx/model.onnx");
		expect(kokoroFiles("gpu")).not.toContain("onnx/model_quantized.onnx");
		expect(kokoroFiles("cpu")).toContain("onnx/model_quantized.onnx");
		expect(kokoroFiles("cpu")).toContain("voices/bm_george.bin");
	});

	test("a new download brings the Italian and French voices with the model", () => {
		for (const variant of ["gpu", "cpu"] as const) {
			expect(kokoroFiles(variant)).toEqual(expect.arrayContaining(["voices/if_sara.bin", "voices/im_nicola.bin", "voices/ff_siwis.bin"]));
		}
	});
});

describe("KokoroModel.download", () => {
	test("fetches every file of the build, reports progress, then is ready", async () => {
		const asked: string[] = [];
		const fetchImpl = async (url: string): Promise<Response> => {
			asked.push(url);
			return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-length": "4" } });
		};
		const model = new KokoroModel(temp(), fetchImpl);
		expect(model.state()).toBe("missing");
		const seen: KokoroProgress[] = [];
		const result = await model.download("cpu", (p) => seen.push(p));
		expect(result.error).toBeUndefined();
		expect(model.state()).toBe("ready");
		expect(model.variant()).toBe("cpu");
		expect(asked).toEqual(kokoroFiles("cpu").map((f) => `${KOKORO_BASE}${f}`));
		expect(seen.at(-1)).toMatchObject({ done: true, received: 4 * asked.length });
		expect([...readFileSync(join(model.dir, "onnx", "model_quantized.onnx"))]).toEqual([1, 2, 3, 4]);
	});

	test("a failed or short file leaves it not ready, with the reason", async () => {
		const short = async (): Promise<Response> => new Response(new Uint8Array([1]), { status: 200, headers: { "content-length": "9" } });
		const model = new KokoroModel(temp(), short);
		expect((await model.download("cpu", () => undefined)).error).toMatch(/incomplete/);
		expect(model.state()).toBe("missing");
		const refused = new KokoroModel(temp(), async () => new Response("no", { status: 403 }));
		expect((await refused.download("gpu", () => undefined)).error).toMatch(/403/);
		expect(refused.variant()).toBeNull();
	});
});

describe("KokoroModel.file", () => {
	const ok = (asked: string[]) => async (url: string): Promise<Response> => {
		asked.push(url);
		return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-length": "4" } });
	};

	/** A download finished by 1.0.14: the model and the English voices, no Italian or French. */
	async function olderInstall(asked: string[], dataDir = temp()): Promise<KokoroModel> {
		const model = new KokoroModel(dataDir, ok(asked));
		await model.download("gpu", () => undefined);
		for (const id of ["if_sara", "im_nicola", "ff_siwis"]) unlinkSync(join(model.dir, "voices", `${id}.bin`));
		asked.length = 0;
		return model;
	}

	test("an older download gets a new voice on first use, alone: the model is not fetched again", async () => {
		const asked: string[] = [];
		const model = await olderInstall(asked);
		expect(await model.file("teez-voice://kokoro/onnx/model.onnx")).toBe(join(model.dir, "onnx", "model.onnx"));
		expect(asked).toEqual([]);
		const [a, b] = await Promise.all([model.file("teez-voice://kokoro/voices/if_sara.bin"), model.file("teez-voice://kokoro/voices/if_sara.bin")]);
		expect(a).toBe(join(model.dir, "voices", "if_sara.bin"));
		expect(b).toBe(a);
		expect(asked).toEqual([`${KOKORO_BASE}voices/if_sara.bin`]);
		expect(model.state()).toBe("ready");
		expect(existsSync(join(model.dir, "voices", "ff_siwis.bin"))).toBe(false);
	});

	test("only voices are fetched on demand, only when the model is there, and a failure is a miss", async () => {
		const asked: string[] = [];
		const model = await olderInstall(asked);
		unlinkSync(join(model.dir, "tokenizer.json"));
		expect(await model.file("teez-voice://kokoro/tokenizer.json")).toBeNull();
		expect(await model.file("teez-voice://kokoro/voices/jf_alpha.bin")).toBeNull();
		expect(asked).toEqual([]);

		const missing = new KokoroModel(temp(), ok(asked));
		expect(await missing.file("teez-voice://kokoro/voices/if_sara.bin")).toBeNull();
		expect(asked).toEqual([]);

		const dataDir = temp();
		await olderInstall(asked, dataDir);
		const refused = new KokoroModel(dataDir, async () => new Response("no", { status: 404 }));
		expect(await refused.file("teez-voice://kokoro/voices/ff_siwis.bin")).toBeNull();
		expect(existsSync(join(refused.dir, "voices", "ff_siwis.bin"))).toBe(false);
	});
});

describe("KokoroModel voices: one at a time or a language at a time", () => {
	const ok = (asked: string[]) => async (url: string): Promise<Response> => {
		asked.push(url);
		return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-length": "4" } });
	};

	test("the first download brings the shared model and only the voices asked for", async () => {
		const asked: string[] = [];
		const model = new KokoroModel(temp(), ok(asked));
		const result = await model.download("cpu", () => undefined, ["af_heart", "if_sara", "ff_siwis"]);
		expect(result.error).toBeUndefined();
		expect(model.state()).toBe("ready");
		expect(asked).toEqual(kokoroFiles("cpu", ["af_heart", "if_sara", "ff_siwis"]).map((f) => `${KOKORO_BASE}${f}`));
		expect(asked.filter((u) => u.includes("/voices/"))).toHaveLength(3);
		expect(model.voicesOnDisk()).toEqual(["af_heart", "if_sara", "ff_siwis"]);
	});

	test("downloads a voice or a whole language next to the model, skipping what is there and ids TeezOS does not use", async () => {
		const asked: string[] = [];
		const model = new KokoroModel(temp(), ok(asked));
		await model.download("cpu", () => undefined, ["af_heart"]);
		asked.length = 0;
		const seen: KokoroProgress[] = [];
		const result = await model.downloadVoices(["af_heart", "if_sara", "im_nicola", "jf_alpha"], (p) => seen.push(p));
		expect(result).toMatchObject({ done: true, received: 8 });
		expect(asked).toEqual([`${KOKORO_BASE}voices/if_sara.bin`, `${KOKORO_BASE}voices/im_nicola.bin`]);
		expect(seen.map((p) => p.done)).toEqual([false, false, true]);
		expect(model.voicesOnDisk()).toEqual(["af_heart", "if_sara", "im_nicola"]);
	});

	test("removes voices (and nothing outside the voice list); the model stays ready", async () => {
		const model = new KokoroModel(temp(), ok([]));
		await model.download("cpu", () => undefined, ["af_heart", "if_sara", "im_nicola"]);
		expect(model.removeVoices(["if_sara", "im_nicola", "../tokenizer"])).toBe(true);
		expect(model.voicesOnDisk()).toEqual(["af_heart"]);
		expect(existsSync(join(model.dir, "tokenizer.json"))).toBe(true);
		expect(model.state()).toBe("ready");
	});

	test("no voices without the model, and nothing is removed while a download runs", async () => {
		const asked: string[] = [];
		const model = new KokoroModel(temp(), ok(asked));
		expect((await model.downloadVoices(["if_sara"], () => undefined)).error).toMatch(/model first/);
		expect(asked).toEqual([]);
		let release: () => void = () => undefined;
		const slow = new KokoroModel(temp(), async () => {
			await new Promise<void>((resolve) => (release = resolve));
			return new Response(new Uint8Array([1]), { status: 200, headers: { "content-length": "1" } });
		});
		const running = slow.download("cpu", () => undefined, []);
		expect(slow.removeVoices(["af_heart"])).toBe(false);
		for (let i = 0; i < 10; i++) {
			release();
			await new Promise((r) => setTimeout(r, 5));
		}
		await running;
	});
});
