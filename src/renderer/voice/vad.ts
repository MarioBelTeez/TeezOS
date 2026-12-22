/**
 * Voice activity detection by loudness, for Talk mode. Each audio frame's
 * level (dBFS) goes in; "start" comes out once speech has lasted long enough
 * to not be a click, "end" once it has been quiet long enough to be the end
 * of a sentence rather than a pause for breath. The background level is
 * learned while nobody speaks, so a fan or a noisy room raises the bar.
 *
 * While TeezOS itself is speaking the bar is higher still (what echo
 * cancellation leaves of its own voice must not count as you), and the first
 * moments of playback are ignored outright.
 */

export type VadOptions = {
	/** How far above the background a frame must be to count as speech. */
	readonly marginDb: number;
	/** Extra margin while TeezOS is speaking. */
	readonly playbackMarginDb: number;
	/** Never treat anything quieter than this as speech, however quiet the room. */
	readonly floorDb: number;
	/** Speech must last this long to start an utterance. */
	readonly minSpeechMs: number;
	/** Barge-in (while TeezOS speaks) must last this long. */
	readonly minBargeInMs: number;
	/** This much quiet ends an utterance. */
	readonly hangoverMs: number;
	/** An utterance is cut here, whatever happens. */
	readonly maxUtteranceMs: number;
	/** The first frames only teach the room's level; nothing counts as speech yet. */
	readonly calibrateMs: number;
};

export const DEFAULT_VAD: VadOptions = {
	marginDb: 14,
	playbackMarginDb: 10,
	floorDb: -52,
	minSpeechMs: 180,
	minBargeInMs: 320,
	hangoverMs: 900,
	maxUtteranceMs: 60_000,
	calibrateMs: 500,
};

export type VadEvent = { readonly kind: "start"; readonly at: number } | { readonly kind: "end"; readonly at: number; readonly durationMs: number };

/** RMS level of a frame in dBFS; -100 for silence. */
export function levelDb(samples: Float32Array): number {
	if (samples.length === 0) return -100;
	let sum = 0;
	for (let i = 0; i < samples.length; i++) {
		const s = samples[i] ?? 0;
		sum += s * s;
	}
	const rms = Math.sqrt(sum / samples.length);
	return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
}

export class EnergyVad {
	readonly #o: VadOptions;
	#noise = -60;
	#speaking = false;
	/** When the current run of loud frames began; null while quiet. */
	#loudSince: number | null = null;
	#quietSince: number | null = null;
	#startedAt = 0;
	#playback = false;
	#ignoreUntil = 0;
	#firstFrame: number | null = null;

	constructor(options: Partial<VadOptions> = {}) {
		this.#o = { ...DEFAULT_VAD, ...options };
	}

	get speaking(): boolean {
		return this.#speaking;
	}

	get noiseDb(): number {
		return this.#noise;
	}

	/** TeezOS started (or stopped) speaking at `now`; its first `graceMs` are ignored. */
	setPlayback(on: boolean, now: number, graceMs = 300): void {
		if (on && !this.#playback) this.#ignoreUntil = now + graceMs;
		this.#playback = on;
		if (on) this.#loudSince = null;
	}

	/** Forget the utterance in progress (after a send, or leaving Talk mode). */
	reset(): void {
		this.#speaking = false;
		this.#loudSince = null;
		this.#quietSince = null;
	}

	threshold(): number {
		return Math.max(this.#o.floorDb, this.#noise + this.#o.marginDb + (this.#playback ? this.#o.playbackMarginDb : 0));
	}

	push(db: number, now: number): VadEvent | null {
		this.#firstFrame ??= now;
		if (now - this.#firstFrame < this.#o.calibrateMs) {
			this.#noise += (Math.min(-25, db) - this.#noise) * 0.3;
			return null;
		}
		if (now < this.#ignoreUntil) return null;
		const loud = db >= this.threshold();
		// A steady sound that never stops (a fan switched on) slowly becomes the room.
		if (loud) this.#noise = Math.min(-25, this.#noise + (db - this.#noise) * 0.002);

		if (!this.#speaking) {
			if (!loud) {
				this.#loudSince = null;
				// The background is learned only from quiet frames, slowly, and
				// falls faster than it rises so one loud moment does not raise it.
				const rate = db < this.#noise ? 0.2 : 0.03;
				this.#noise = Math.min(-25, this.#noise + (db - this.#noise) * rate);
				return null;
			}
			this.#loudSince ??= now;
			const needed = this.#playback ? this.#o.minBargeInMs : this.#o.minSpeechMs;
			if (now - this.#loudSince < needed) return null;
			this.#speaking = true;
			this.#startedAt = this.#loudSince;
			this.#quietSince = null;
			return { kind: "start", at: this.#startedAt };
		}

		if (now - this.#startedAt >= this.#o.maxUtteranceMs) return this.#end(now);
		if (loud) {
			this.#quietSince = null;
			return null;
		}
		this.#quietSince ??= now;
		return now - this.#quietSince >= this.#o.hangoverMs ? this.#end(now) : null;
	}

	#end(now: number): VadEvent {
		const event: VadEvent = { kind: "end", at: now, durationMs: now - this.#startedAt };
		this.reset();
		return event;
	}
}

/** Linear-interpolated resampling, enough for speech going to Whisper. */
export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
	if (toRate >= fromRate) return input;
	const ratio = fromRate / toRate;
	const length = Math.floor(input.length / ratio);
	const out = new Float32Array(length);
	for (let i = 0; i < length; i++) {
		const position = i * ratio;
		const index = Math.floor(position);
		const fraction = position - index;
		const a = input[index] ?? 0;
		const b = input[index + 1] ?? a;
		out[i] = a + (b - a) * fraction;
	}
	return out;
}

/** 16-bit mono PCM WAV: small, and something Whisper reads. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
	const bytes = new Uint8Array(44 + samples.length * 2);
	const view = new DataView(bytes.buffer);
	const text = (offset: number, value: string): void => {
		for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
	};
	text(0, "RIFF");
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, "WAVE");
	text(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, samples.length * 2, true);
	for (let i = 0; i < samples.length; i++) {
		const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
		view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
	}
	return bytes;
}
