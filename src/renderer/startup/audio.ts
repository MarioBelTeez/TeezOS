import type { StartupAnimation } from "./scene.ts";

/**
 * The sound of a startup animation, one finished piece played on the
 * animation's clock: nothing is scheduled while the picture runs, so the two
 * cannot drift. No device, no permission, a failure: the picture goes on in
 * silence. The sounds are written in code (scenes/<name>/sound.ts), but made
 * ahead of time: making one takes half a second that a launch does not have.
 */

const RATE = 48_000;
/** Enough to start picture and sound together. */
const LEAD_S = 0.05;

/** The page may fetch nothing, not even a data URL. */
function bytesOf(dataUrl: string): ArrayBuffer {
	const text = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
	return bytes.buffer;
}

/** The slider's 0 to 100 as a gain that sounds even along the way. */
export const gainFor = (volume: number): number => Math.min(1, Math.max(0, volume / 100)) ** 1.4;

export class StartupSound {
	#context: AudioContext | null = null;
	#source: AudioBufferSourceNode | null = null;
	#gain: GainNode | null = null;
	#buffer: AudioBuffer | null = null;

	/** Never throws, and never holds the picture up for long. */
	async prepare(animation: StartupAnimation, patience: number): Promise<void> {
		try {
			const context = new AudioContext({ latencyHint: "interactive", sampleRate: RATE });
			this.#context = context;
			const ready = Promise.all([context.decodeAudioData(bytesOf(animation.sound)), context.state === "running" ? null : context.resume()]);
			const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), patience));
			const result = await Promise.race([ready, late]);
			if (this.#context !== context) return;
			if (result && context.state === "running") this.#buffer = result[0];
			else this.dispose();
		} catch {
			this.dispose();
		}
	}

	/** Starts now; returns how many milliseconds from now the sound is heard. */
	start(volume: number): number {
		const context = this.#context;
		if (!context || !this.#buffer) return 0;
		const gain = context.createGain();
		gain.gain.value = gainFor(volume);
		const source = context.createBufferSource();
		source.buffer = this.#buffer;
		source.connect(gain).connect(context.destination);
		source.start(context.currentTime + LEAD_S);
		this.#source = source;
		this.#gain = gain;
		return (LEAD_S + Math.min(0.12, context.outputLatency || context.baseLatency || 0)) * 1000;
	}

	/** Fades out in `seconds`, then lets go of everything. */
	stop(seconds: number): void {
		const context = this.#context;
		if (!context || !this.#gain || !this.#source) {
			this.dispose();
			return;
		}
		const now = context.currentTime;
		this.#gain.gain.cancelScheduledValues(now);
		this.#gain.gain.setValueAtTime(this.#gain.gain.value, now);
		this.#gain.gain.linearRampToValueAtTime(0, now + seconds);
		this.#source.stop(now + seconds + 0.02);
		setTimeout(() => this.dispose(), seconds * 1000 + 60);
	}

	dispose(): void {
		const context = this.#context;
		this.#context = null;
		this.#source?.disconnect();
		this.#gain?.disconnect();
		this.#source = null;
		this.#gain = null;
		this.#buffer = null;
		if (context && context.state !== "closed") void context.close().catch(() => undefined);
	}
}
