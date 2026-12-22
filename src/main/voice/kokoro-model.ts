import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { KokoroVariant } from "../../shared/voice.ts";
import { KOKORO_VOICES } from "../../shared/kokoro-voices.ts";

/**
 * Kokoro's model on disk. Nothing ships in the installer: the first time
 * Kokoro is picked, the model, its tokenizer and the voices (English,
 * Italian, French: about 16 MB) are downloaded from Hugging Face into the app's data folder, with
 * progress. Which model depends on the PC: the full-precision one (about
 * 325 MB) runs on the graphics card through WebGPU, faster than real time;
 * without a usable GPU the quantized one (about 90 MB) runs on the CPU,
 * which is slower than real time on most PCs. The window then reads them through the
 * `teez-voice://kokoro/…` scheme, which serves exactly these files and
 * nothing else. A voice added in a later version (Italian and French came
 * after 1.0.14) is fetched the first time it is asked for, so an older download
 * is completed without fetching the model again.
 *
 * Only data comes from the download (weights, tokenizer, voice vectors). The
 * code that runs it (kokoro-js, ONNX Runtime's WebAssembly) ships with the app.
 */

export const KOKORO_REPO = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_BASE = `https://huggingface.co/${KOKORO_REPO}/resolve/main/`;
export const KOKORO_DIR_NAME = "kokoro-82m-v1.0";
export const KOKORO_SCHEME = "teez-voice";

export const KOKORO_MODEL_FILE: Readonly<Record<KokoroVariant, string>> = { gpu: "onnx/model.onnx", cpu: "onnx/model_quantized.onnx" };
const MODEL_BYTES: Readonly<Record<KokoroVariant, number>> = { gpu: 325_500_000, cpu: 92_400_000 };

const TOKENIZER: readonly string[] = ["config.json", "tokenizer.json", "tokenizer_config.json"];
const VOICE_FILES: readonly string[] = KOKORO_VOICES.map((v) => `voices/${v}.bin`);
/** A voice is a 510 × 256 float32 table: every one is this size. */
const VOICE_BYTES = 522_240;

/** What one variant needs on disk. */
export function kokoroFiles(variant: KokoroVariant): readonly string[] {
	return [...TOKENIZER, KOKORO_MODEL_FILE[variant], ...VOICE_FILES];
}

/** Every file the scheme may serve. */
export const KOKORO_FILES: readonly string[] = [...TOKENIZER, KOKORO_MODEL_FILE.gpu, KOKORO_MODEL_FILE.cpu, ...VOICE_FILES];

/** Written last: its presence means every file of that variant arrived whole. */
const complete = (variant: KokoroVariant): string => `.complete-${variant}`;

export type KokoroState = "missing" | "downloading" | "ready";
export type KokoroProgress = { readonly received: number; readonly total: number; readonly file: string; readonly done: boolean; readonly error?: string };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The file a `teez-voice://kokoro/<path>` request may read, or null for anything else. */
export function resolveKokoroFile(dir: string, url: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== `${KOKORO_SCHEME}:` || parsed.hostname !== "kokoro") return null;
	const path = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
	if (!KOKORO_FILES.includes(path)) return null;
	const full = normalize(join(dir, path));
	return full.startsWith(normalize(dir) + sep) ? full : null;
}

export class KokoroModel {
	readonly dir: string;
	readonly #fetch: Fetch;
	#downloading: Promise<KokoroProgress> | null = null;
	/** Voice files being fetched on demand, so two requests share one download. */
	readonly #fetching = new Map<string, Promise<string | null>>();

	constructor(dataDir: string, fetchImpl: Fetch = fetch) {
		this.dir = join(dataDir, "voices", KOKORO_DIR_NAME);
		this.#fetch = fetchImpl;
	}

	state(): KokoroState {
		if (this.#downloading) return "downloading";
		return this.variant() ? "ready" : "missing";
	}

	/** The downloaded variant (the GPU one when both are there), or null. */
	variant(): KokoroVariant | null {
		if (existsSync(join(this.dir, complete("gpu")))) return "gpu";
		if (existsSync(join(this.dir, complete("cpu")))) return "cpu";
		return null;
	}

	/** Downloads what is missing; a second call while one runs joins it. */
	download(variant: KokoroVariant, onProgress: (progress: KokoroProgress) => void): Promise<KokoroProgress> {
		this.#downloading ??= this.#run(variant, onProgress).finally(() => {
			this.#downloading = null;
		});
		return this.#downloading;
	}

	remove(): void {
		if (this.#downloading) return;
		rmSync(this.dir, { recursive: true, force: true });
	}

	/**
	 * The file on disk for a `teez-voice://kokoro/…` request, or null. A voice
	 * missing from a finished download (one TeezOS added later) is fetched
	 * first; anything else missing stays missing.
	 */
	file(url: string): Promise<string | null> {
		if (this.state() !== "ready") return Promise.resolve(null);
		const full = resolveKokoroFile(this.dir, url);
		if (!full) return Promise.resolve(null);
		if (existsSync(full) && statSync(full).size > 0) return Promise.resolve(full);
		const path = relative(this.dir, full).split(sep).join("/");
		if (!VOICE_FILES.includes(path)) return Promise.resolve(null);
		let pending = this.#fetching.get(path);
		if (!pending) {
			pending = this.#fetchFile(path)
				.then(() => full)
				.catch(() => null)
				.finally(() => this.#fetching.delete(path));
			this.#fetching.set(path, pending);
		}
		return pending;
	}

	/** Fetches one file into place (through a `.part` file, so a cut download is never mistaken for a whole one); returns its size. */
	async #fetchFile(file: string, { onLength, onChunk }: { onLength?: (bytes: number) => void; onChunk?: (bytes: number) => void } = {}): Promise<number> {
		const target = join(this.dir, file);
		mkdirSync(dirname(target), { recursive: true });
		const response = await this.#fetch(`${KOKORO_BASE}${file}`, { signal: AbortSignal.timeout(10 * 60_000) });
		if (!response.ok || !response.body) throw new Error(`Hugging Face answered ${response.status} for ${file}.`);
		const length = Number(response.headers.get("content-length"));
		if (Number.isFinite(length) && length > 0) onLength?.(length);
		const temp = `${target}.part`;
		let got = 0;
		const counted = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>);
		counted.on("data", (chunk: Buffer) => {
			got += chunk.byteLength;
			onChunk?.(chunk.byteLength);
		});
		await pipeline(counted, createWriteStream(temp));
		if (Number.isFinite(length) && length > 0 && got !== length) throw new Error(`${file} arrived incomplete.`);
		renameSync(temp, target);
		return got;
	}

	async #run(variant: KokoroVariant, onProgress: (progress: KokoroProgress) => void): Promise<KokoroProgress> {
		mkdirSync(this.dir, { recursive: true });
		let received = 0;
		// Sizes are learned as each file starts; the model dominates, so the
		// estimate is close from the first file on.
		let total = 0;
		const estimate = MODEL_BYTES[variant] + KOKORO_VOICES.length * VOICE_BYTES + 3_000_000;
		let lastReport = 0;
		const report = (file: string, force = false): void => {
			const now = Date.now();
			if (!force && now - lastReport < 150) return;
			lastReport = now;
			onProgress({ received, total: Math.max(total, estimate, received), file, done: false });
		};
		try {
			for (const file of kokoroFiles(variant)) {
				const target = join(this.dir, file);
				if (existsSync(target) && statSync(target).size > 0) {
					received += statSync(target).size;
					continue;
				}
				await this.#fetchFile(file, {
					onLength: (bytes) => {
						total += bytes;
					},
					onChunk: (bytes) => {
						received += bytes;
						report(file);
					},
				});
				report(file, true);
			}
			writeFileSync(join(this.dir, complete(variant)), new Date().toISOString());
			const done: KokoroProgress = { received, total: received, file: "", done: true };
			onProgress(done);
			return done;
		} catch (error) {
			const failed: KokoroProgress = { received, total, file: "", done: true, error: error instanceof Error ? error.message : String(error) };
			onProgress(failed);
			return failed;
		}
	}
}
