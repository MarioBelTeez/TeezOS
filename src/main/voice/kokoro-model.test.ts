import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { KOKORO_BASE, KokoroModel, kokoroFiles, resolveKokoroFile, type KokoroProgress } from "./kokoro-model.ts";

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
});

describe("kokoroFiles", () => {
	test("each build has its own model next to the shared tokenizer and voices", () => {
		expect(kokoroFiles("gpu")).toContain("onnx/model.onnx");
		expect(kokoroFiles("gpu")).not.toContain("onnx/model_quantized.onnx");
		expect(kokoroFiles("cpu")).toContain("onnx/model_quantized.onnx");
		expect(kokoroFiles("cpu")).toContain("voices/bm_george.bin");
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
