/// <reference lib="webworker" />
/**
 * Kokoro 82M, run in a worker so the window never stutters while a sentence
 * is made. The model files come from the app's data folder through
 * `teez-voice://kokoro/…` (downloaded once, see main/voice/kokoro-model.ts);
 * ONNX Runtime's WebAssembly ships with the app. Nothing here reaches the
 * internet: every Hugging Face address is answered from the local copy, and
 * anything else is refused.
 *
 * English voices use kokoro-js's own `generate()`. Italian and French ones are
 * phonemized by eSpeak NG in their language (phonemizer, taught those two
 * languages at build time: scripts/vite-espeak-languages.ts), tokenized, and
 * given to `generate_from_ids` (see kokoro-text.ts).
 */

// The build of ONNX Runtime that transformers.js bundles is the JSEP one; its WebAssembly is this file.
import wasmUrl from "../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url";
import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { phonemize } from "phonemizer";
import { KOKORO_VOICES } from "../../shared/kokoro-voices.ts";
import { kokoroPath, limitPeak, phonemizeForKokoro } from "./kokoro-text.ts";

const HF = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/";
const LOCAL = "teez-voice://kokoro/";

type Request = { readonly type: "load"; readonly variant: "gpu" | "cpu" } | { readonly type: "speak"; readonly id: number; readonly text: string; readonly voice: string; readonly speed: number };

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
	const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
	if (url.startsWith(HF)) {
		const path = url.slice(HF.length).split("?")[0] ?? "";
		const local = realFetch(`${LOCAL}${path}`, init);
		// kokoro-js would read (and cache) a refusal's body as the voice: a missing voice is an error instead.
		if (!path.startsWith("voices/")) return local;
		return local.then((response) => {
			if (!response.ok) throw new Error(`The voice ${path.slice(7, -4)} is not available (${response.status}).`);
			return response;
		});
	}
	const target = new URL(url, self.location.href);
	// The app's own files (the WebAssembly), in a packaged app (file:) or a dev run (the dev server).
	if (["file:", "blob:", "data:", `${LOCAL.split("//")[0]}`].includes(target.protocol) || target.origin === self.location.origin) return realFetch(input, init);
	return Promise.reject(new Error(`The local voice does not go online (${url}).`));
}) as typeof fetch;

type Audio = { audio: Float32Array; sampling_rate: number };
type Tts = {
	generate: (text: string, options: { voice: string; speed: number }) => Promise<Audio>;
	generate_from_ids: (ids: unknown, options: { voice: string; speed: number }) => Promise<Audio>;
	tokenizer: (text: string, options: { truncation: boolean }) => { input_ids: unknown };
};

/** One sentence: English through kokoro-js, Italian and French through eSpeak in their language. */
async function speak(model: Tts, text: string, voice: string, speed: number): Promise<{ samples: Float32Array; sampleRate: number }> {
	const path = kokoroPath(voice);
	if (path.kind === "english") {
		const audio = await model.generate(text, { voice, speed });
		return { samples: new Float32Array(audio.audio), sampleRate: audio.sampling_rate };
	}
	if (!KOKORO_VOICES.includes(voice)) throw new Error(`Kokoro has no voice "${voice}".`);
	const phonemes = await phonemizeForKokoro(text, path.language, phonemize);
	// Nothing to say (only symbols): a moment of silence, not an error.
	if (!phonemes) return { samples: new Float32Array(240), sampleRate: 24_000 };
	const { input_ids } = model.tokenizer(phonemes, { truncation: true });
	const audio = await model.generate_from_ids(input_ids, { voice, speed });
	return { samples: new Float32Array(audio.audio), sampleRate: audio.sampling_rate };
}

let tts: Promise<Tts> | null = null;

/** GPU: full precision through WebGPU. CPU: the quantized model on WebAssembly, one thread. */
async function load(variant: "gpu" | "cpu"): Promise<Tts> {
	env.allowLocalModels = false;
	env.useBrowserCache = false;
	const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
	if (onnx.wasm) {
		onnx.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
		// Threads need a cross-origin-isolated page, which the app is not.
		onnx.wasm.numThreads = 1;
	}
	const model = (await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", variant === "gpu" ? { dtype: "fp32", device: "webgpu" } : { dtype: "q8", device: "wasm" })) as unknown as Tts;
	// The first sentence on a GPU compiles its shaders (seconds): do it now, not on your first reply.
	if (variant === "gpu") await model.generate("Ready.", { voice: "af_heart", speed: 1 });
	return model;
}

self.onmessage = async (event: MessageEvent<Request>) => {
	const request = event.data;
	try {
		if (request.type === "load") tts ??= load(request.variant);
		if (!tts) throw new Error("The local voice is not loaded.");
		const model = await tts;
		if (request.type === "load") {
			self.postMessage({ type: "loaded" });
			return;
		}
		const { samples, sampleRate } = await speak(model, request.text, request.voice, request.speed);
		limitPeak(samples);
		self.postMessage({ type: "audio", id: request.id, audio: samples, sampleRate }, [samples.buffer]);
	} catch (error) {
		if (request.type === "load") tts = null;
		const message = error instanceof Error ? error.message : String(error);
		self.postMessage({ type: "error", id: request.type === "speak" ? request.id : -1, message });
	}
};
