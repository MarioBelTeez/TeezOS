import { downsample, encodeWav } from "./vad.ts";

/**
 * The microphone for Talk mode: raw frames from Web Audio, with echo
 * cancellation on so TeezOS hears less of itself. Frames are kept for a
 * moment (the pre-roll) so the first syllable before the VAD was sure is not
 * lost; an utterance is cut from them and sent as 16 kHz WAV.
 *
 * A ScriptProcessorNode rather than an AudioWorklet: it needs no module URL,
 * so nothing in the page's CSP changes.
 */

const FRAME = 1024;
const PREROLL_MS = 450;
export const WHISPER_RATE = 16_000;

export type MicFrame = { readonly samples: Float32Array; readonly sampleRate: number; readonly at: number };

export class Mic {
	#stream: MediaStream | null = null;
	#context: AudioContext | null = null;
	#processor: ScriptProcessorNode | null = null;
	#preroll: Float32Array[] = [];
	#capture: Float32Array[] | null = null;
	#rate = 48_000;

	/** Throws a message a person can act on when the mic cannot be had. */
	async start(onFrame: (frame: MicFrame) => void): Promise<void> {
		try {
			this.#stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
		} catch (error) {
			const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
			throw new Error(denied ? "The microphone is blocked. Allow it in Windows Settings → Privacy → Microphone." : "No microphone was found.");
		}
		const context = new AudioContext();
		this.#context = context;
		this.#rate = context.sampleRate;
		const source = context.createMediaStreamSource(this.#stream);
		const processor = context.createScriptProcessor(FRAME, 1, 1);
		const mute = context.createGain();
		mute.gain.value = 0;
		const keep = Math.ceil((PREROLL_MS / 1000) * this.#rate / FRAME);
		processor.onaudioprocess = (event) => {
			const samples = new Float32Array(event.inputBuffer.getChannelData(0));
			if (this.#capture) this.#capture.push(samples);
			this.#preroll.push(samples);
			if (this.#preroll.length > keep) this.#preroll.shift();
			onFrame({ samples, sampleRate: this.#rate, at: performance.now() });
		};
		source.connect(processor);
		// A processor only runs when connected onward; through a muted gain nothing is heard.
		processor.connect(mute);
		mute.connect(context.destination);
		this.#processor = processor;
	}

	/** Start keeping an utterance, beginning with the pre-roll. */
	beginCapture(): void {
		this.#capture = [...this.#preroll];
	}

	/** Stop keeping, and return what was kept as WAV (null when nothing was). */
	endCapture(): Uint8Array | null {
		const frames = this.#capture;
		this.#capture = null;
		if (!frames || frames.length === 0) return null;
		const total = frames.reduce((n, f) => n + f.length, 0);
		const all = new Float32Array(total);
		let offset = 0;
		for (const f of frames) {
			all.set(f, offset);
			offset += f.length;
		}
		return encodeWav(downsample(all, this.#rate, WHISPER_RATE), WHISPER_RATE);
	}

	dropCapture(): void {
		this.#capture = null;
	}

	get capturing(): boolean {
		return this.#capture !== null;
	}

	stop(): void {
		this.#capture = null;
		this.#preroll = [];
		if (this.#processor) this.#processor.onaudioprocess = null;
		this.#processor?.disconnect();
		this.#processor = null;
		this.#stream?.getTracks().forEach((track) => track.stop());
		this.#stream = null;
		void this.#context?.close().catch(() => undefined);
		this.#context = null;
	}
}
