import type { TtsEngineId } from "../../shared/voice.ts";
import { resolveKokoroVoice, type ReplyLanguage } from "../../shared/kokoro-voices.ts";

/**
 * The one voice TeezOS speaks with: a queue of sentences, each turned into
 * sound by the chosen engine and played in order. The next sentence is
 * prepared while the current one plays, so a network engine leaves no gap.
 *
 * - System: Web Speech in the window, offline, free, any installed voice.
 * - ElevenLabs: MP3 from the main process (the key stays there), decoded and
 *   played through Web Audio.
 * - Kokoro: PCM made on this computer by a worker (see kokoro-engine.ts).
 *   With its Auto voice, each sentence is read by the English, Italian or
 *   French voice its words call for.
 *
 * Web Audio is used for the last two so no media URL is needed (the page's
 * CSP stays as it was) and so the level of what is played can be read.
 */

export type SpeakerConfig = {
	readonly engine: TtsEngineId;
	readonly systemVoice: string;
	readonly elevenVoiceId: string;
	readonly kokoroVoice: string;
	readonly rate: number;
};

type Prepared = { readonly kind: "speech"; readonly text: string } | { readonly kind: "buffer"; readonly buffer: AudioBuffer } | { readonly kind: "skip" };

type Item = { readonly text: string; prepared: Promise<Prepared> | null };

export type SpeakerEvent = { readonly kind: "start" } | { readonly kind: "idle" } | { readonly kind: "error"; readonly message: string };

/** Makes PCM for one sentence on this computer; set when the Kokoro engine is loaded. */
export type LocalSynth = (text: string, voice: string, rate: number) => Promise<{ readonly audio: Float32Array; readonly sampleRate: number }>;

const PREFETCH = 2;

class Speaker {
	#config: SpeakerConfig = { engine: "system", systemVoice: "", elevenVoiceId: "", kokoroVoice: "", rate: 1 };
	#queue: Item[] = [];
	#playing = false;
	/** Bumped by stop(): work started before it is dropped when it finishes. */
	#generation = 0;
	#context: AudioContext | null = null;
	#analyser: AnalyserNode | null = null;
	#source: AudioBufferSourceNode | null = null;
	#listeners = new Set<(event: SpeakerEvent) => void>();
	#local: LocalSynth | null = null;
	#warned = new Set<string>();
	/** Auto's language so far: a sentence too short to tell keeps the one before. */
	#autoLanguage: ReplyLanguage | null = null;

	configure(config: SpeakerConfig): void {
		this.#config = config;
	}

	setLocalSynth(synth: LocalSynth | null): void {
		this.#local = synth;
	}

	get speaking(): boolean {
		return this.#playing || this.#queue.length > 0;
	}

	subscribe(listener: (event: SpeakerEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#emit(event: SpeakerEvent): void {
		for (const listener of this.#listeners) listener(event);
	}

	enqueue(texts: readonly string[]): void {
		const clean = texts.map((t) => t.trim()).filter(Boolean);
		if (clean.length === 0) return;
		for (const text of clean) this.#queue.push({ text, prepared: null });
		this.#prefetch();
		if (!this.#playing) void this.#run();
	}

	/** Silence now, and forget everything queued. */
	stop(): void {
		const was = this.speaking;
		this.#generation += 1;
		this.#queue = [];
		if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
		try {
			this.#source?.stop();
		} catch {
			// already stopped
		}
		this.#source = null;
		this.#playing = false;
		if (was) this.#emit({ kind: "idle" });
	}

	/** 0–1: how loud what is playing is right now (for the meter). */
	level(): number {
		if (!this.#analyser || !this.#source) return this.#playing ? 0.3 : 0;
		const data = new Float32Array(this.#analyser.fftSize);
		this.#analyser.getFloatTimeDomainData(data);
		let peak = 0;
		for (const v of data) peak = Math.max(peak, Math.abs(v));
		return Math.min(1, peak * 1.5);
	}

	#audio(): AudioContext {
		if (!this.#context) {
			this.#context = new AudioContext();
			this.#analyser = this.#context.createAnalyser();
			this.#analyser.fftSize = 512;
			this.#analyser.connect(this.#context.destination);
		}
		if (this.#context.state === "suspended") void this.#context.resume();
		return this.#context;
	}

	#prefetch(): void {
		for (let i = 0; i < Math.min(PREFETCH, this.#queue.length); i++) {
			const item = this.#queue[i]!;
			item.prepared ??= this.#prepare(item.text);
		}
	}

	async #prepare(text: string): Promise<Prepared> {
		const { engine, elevenVoiceId, kokoroVoice, rate } = this.#config;
		try {
			if (engine === "elevenlabs") {
				const result = await window.teez.voice.elevenSpeak(text, elevenVoiceId, rate);
				if (!result.ok) throw new Error(result.message);
				const bytes = result.audio;
				const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
				return { kind: "buffer", buffer: await this.#audio().decodeAudioData(copy) };
			}
			if (engine === "kokoro") {
				if (!this.#local) throw new Error("The Kokoro voice is not loaded.");
				// Sentences are prepared in order, so Auto's language carries from one to the next.
				const pick = resolveKokoroVoice(kokoroVoice, text, this.#autoLanguage);
				this.#autoLanguage = pick.language;
				const { audio, sampleRate } = await this.#local(text, pick.voice, rate);
				const buffer = this.#audio().createBuffer(1, audio.length, sampleRate);
				buffer.copyToChannel(audio as Float32Array<ArrayBuffer>, 0);
				return { kind: "buffer", buffer };
			}
		} catch (error) {
			// The sentence is still said, by the system voice; the reason is shown once.
			const message = error instanceof Error ? error.message : String(error);
			if (!this.#warned.has(message)) {
				this.#warned.add(message);
				this.#emit({ kind: "error", message });
			}
		}
		return { kind: "speech", text };
	}

	async #run(): Promise<void> {
		const generation = this.#generation;
		this.#playing = true;
		let started = false;
		while (this.#queue.length > 0 && generation === this.#generation) {
			const item = this.#queue[0]!;
			item.prepared ??= this.#prepare(item.text);
			const prepared = await item.prepared;
			if (generation !== this.#generation) return;
			this.#queue.shift();
			this.#prefetch();
			if (!started) {
				started = true;
				this.#emit({ kind: "start" });
			}
			await this.#play(prepared);
		}
		if (generation !== this.#generation) return;
		this.#playing = false;
		this.#emit({ kind: "idle" });
	}

	#play(prepared: Prepared): Promise<void> {
		if (prepared.kind === "skip") return Promise.resolve();
		if (prepared.kind === "buffer") {
			return new Promise((resolve) => {
				const context = this.#audio();
				const source = context.createBufferSource();
				source.buffer = prepared.buffer;
				source.connect(this.#analyser!);
				source.onended = () => {
					if (this.#source === source) this.#source = null;
					resolve();
				};
				this.#source = source;
				source.start();
			});
		}
		return new Promise((resolve) => {
			if (typeof speechSynthesis === "undefined") {
				resolve();
				return;
			}
			const utterance = new SpeechSynthesisUtterance(prepared.text);
			const voice = this.#config.systemVoice ? speechSynthesis.getVoices().find((v) => v.name === this.#config.systemVoice) : undefined;
			if (voice) {
				utterance.voice = voice;
				utterance.lang = voice.lang;
			}
			utterance.rate = this.#config.rate;
			// Chromium sometimes never fires "end" for a cancelled utterance: a timer backs it up.
			const guard = setTimeout(resolve, 2000 + prepared.text.length * 120);
			const done = (): void => {
				clearTimeout(guard);
				resolve();
			};
			utterance.onend = done;
			utterance.onerror = done;
			speechSynthesis.speak(utterance);
		});
	}
}

export const speaker = new Speaker();

/** The system voices, which load late in Chromium; resolves once they are listed. */
export function systemVoices(): Promise<readonly SpeechSynthesisVoice[]> {
	if (typeof speechSynthesis === "undefined") return Promise.resolve([]);
	const now = speechSynthesis.getVoices();
	if (now.length > 0) return Promise.resolve(now);
	return new Promise((resolve) => {
		const done = (): void => resolve(speechSynthesis.getVoices());
		speechSynthesis.addEventListener("voiceschanged", done, { once: true });
		setTimeout(done, 1500);
	});
}
