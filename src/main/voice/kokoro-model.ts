import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
// Sizes live in shared/voice.ts, so the window can say how big the download is.
import { KOKORO_VOICE_BYTES, kokoroDownloadBytes, type KokoroVariant } from "../../shared/voice.ts";
import { KOKORO_VOICES } from "../../shared/kokoro-voices.ts";

/**
 * Kokoro's model on disk. Nothing ships in the installer: the first time
 * Kokoro is used, the model and its tokenizer (shared by every voice) and only
 * the voices the current pick needs (Auto: one per language) are downloaded
 * from Hugging Face into the app's data folder, with progress. Every other
 * voice is a small file of its own (about 0.5 MB), downloaded and removed one
 * by one or a language at a time from Settings, or fetched the first time it
 * speaks. Which model depends on the PC: the full-precision one (about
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

const TOKENIZER: readonly string[] = ["config.json", "tokenizer.json", "tokenizer_config.json"];
const VOICE_FILES: readonly string[] = KOKORO_VOICES.map((v) => `voices/${v}.bin`);

const voiceFile = (id: string): string => `voices/${id}.bin`;

/** What one variant needs on disk, with the given voices (all of them by default). */
export function kokoroFiles(variant: KokoroVariant, voices: readonly string[] = KOKORO_VOICES): readonly string[] {
	return [...TOKENIZER, KOKORO_MODEL_FILE[variant], ...voices.filter((id) => KOKORO_VOICES.includes(id)).map(voiceFile)];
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
	/** Voice files being downloaded or removed from Settings, one job at a time. */
	#voiceJob: Promise<KokoroProgress> | null = null;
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

	/** Downloads the model and the given voices where missing (every voice by default); a second call while one runs joins it. */
	download(variant: KokoroVariant, onProgress: (progress: KokoroProgress) => void, voices: readonly string[] = KOKORO_VOICES): Promise<KokoroProgress> {
		this.#downloading ??= this.#run(variant, onProgress, voices).finally(() => {
			this.#downloading = null;
		});
		return this.#downloading;
	}

	remove(): void {
		if (this.#downloading || this.#voiceJob) return;
		rmSync(this.dir, { recursive: true, force: true });
	}

	/** The voices whose files are on this PC, in KOKORO_VOICES order. */
	voicesOnDisk(): string[] {
		return KOKORO_VOICES.filter((id) => {
			const file = join(this.dir, voiceFile(id));
			return existsSync(file) && statSync(file).size > 0;
		});
	}

	/**
	 * Downloads voice files (one voice, or a whole language) next to a model
	 * that is already here; ids TeezOS does not use are ignored. One job at a
	 * time: a second call while one runs waits for it, then runs.
	 */
	downloadVoices(ids: readonly string[], onProgress: (progress: KokoroProgress) => void): Promise<KokoroProgress> {
		const job = (this.#voiceJob ?? Promise.resolve(null)).then(() => this.#fetchVoices(ids, onProgress));
		const settled = job.finally(() => {
			if (this.#voiceJob === settled) this.#voiceJob = null;
		});
		this.#voiceJob = settled;
		return settled;
	}

	/** Deletes voice files; false (nothing deleted) while a download runs. Ids TeezOS does not use are ignored. */
	removeVoices(ids: readonly string[]): boolean {
		if (this.#downloading || this.#voiceJob) return false;
		for (const id of ids) {
			if (!KOKORO_VOICES.includes(id)) continue;
			const file = join(this.dir, voiceFile(id));
			if (existsSync(file)) unlinkSync(file);
		}
		return true;
	}

	async #fetchVoices(ids: readonly string[], onProgress: (progress: KokoroProgress) => void): Promise<KokoroProgress> {
		if (this.state() !== "ready") {
			const failed: KokoroProgress = { received: 0, total: 0, file: "", done: true, error: "Download the Kokoro model first." };
			onProgress(failed);
			return failed;
		}
		const wanted = [...new Set(ids)].filter((id) => KOKORO_VOICES.includes(id) && !this.voicesOnDisk().includes(id));
		const total = wanted.length * KOKORO_VOICE_BYTES;
		let received = 0;
		try {
			for (const id of wanted) {
				onProgress({ received, total, file: voiceFile(id), done: false });
				received += await this.#fetchFile(voiceFile(id));
			}
			const done: KokoroProgress = { received, total: received, file: "", done: true };
			onProgress(done);
			return done;
		} catch (error) {
			const failed: KokoroProgress = { received, total, file: "", done: true, error: error instanceof Error ? error.message : String(error) };
			onProgress(failed);
			return failed;
		}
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

	async #run(variant: KokoroVariant, onProgress: (progress: KokoroProgress) => void, voices: readonly string[]): Promise<KokoroProgress> {
		mkdirSync(this.dir, { recursive: true });
		let received = 0;
		// Sizes are learned as each file starts; the model dominates, so the
		// estimate is close from the first file on.
		let total = 0;
		const files = kokoroFiles(variant, voices);
		const estimate = kokoroDownloadBytes(variant, files.length - TOKENIZER.length - 1);
		let lastReport = 0;
		const report = (file: string, force = false): void => {
			const now = Date.now();
			if (!force && now - lastReport < 150) return;
			lastReport = now;
			onProgress({ received, total: Math.max(total, estimate, received), file, done: false });
		};
		try {
			for (const file of files) {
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
