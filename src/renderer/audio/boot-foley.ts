import { createRecipe, renderRecipe, type PackName, type CueName, type RenderedSound, type SoundRecipe } from "uisfx";
import type { BootSoundId } from "../../shared/sound.ts";

/**
 * Multi-layered physical boot foley for startup animations (`playBootSound`).
 *
 * Why this exists: single-layer oscillator triads (C-E-G sine waves) sound
 * cheap and generic. Each boot signature here layers `uisfx` physical foley
 * models (`paper`, `brush`, `wood`, `transient`, `bitDepth`, FM harmonics,
 * stereo pan sweeps) over a damped sub-bass thud (`58 Hz -> 34 Hz`) and trims
 * with a cosine tail fade so startup hits feel fast, tactile, and cut-like
 * (~0.38s - 0.46s) with zero DC offset or tail clicks.
 */

export type BootBuffer = {
	readonly sampleRate: number;
	readonly duration: number;
	readonly left: Float32Array;
	readonly right: Float32Array;
	readonly peak: number;
};

type LayerSpec = {
	readonly atSec: number;
	readonly gain: number;
	readonly sound: RenderedSound;
};

function mixInto(outL: Float32Array, outR: Float32Array, sampleRate: number, layer: LayerSpec): void {
	const offset = Math.max(0, Math.round(layer.atSec * sampleRate));
	const len = Math.min(layer.sound.left.length, outL.length - offset);
	for (let i = 0; i < len; i++) {
		outL[offset + i]! += layer.sound.left[i]! * layer.gain;
		outR[offset + i]! += layer.sound.right[i]! * layer.gain;
	}
}

/** Tight exponential sub-impact thud (`startHz -> endHz`) with soft saturation for physical weight. */
function renderSubImpact(sampleRate: number, durationSec: number, startHz: number, endHz: number, decayRate: number): RenderedSound {
	const frames = Math.max(1, Math.round(durationSec * sampleRate));
	const left = new Float32Array(frames);
	const right = new Float32Array(frames);
	let phase = 0;
	const attackFrames = Math.max(1, Math.round(0.003 * sampleRate));
	for (let i = 0; i < frames; i++) {
		const t = i / sampleRate;
		const progress = i / frames;
		const hz = endHz + (startHz - endHz) * Math.exp(-progress * 6.5);
		phase += (2 * Math.PI * hz) / sampleRate;
		const attack = i < attackFrames ? i / attackFrames : 1;
		const env = attack * Math.exp(-t * decayRate);
		// Soft tanh-like drive gives small laptop speakers an audible upper harmonic without mud.
		const raw = Math.sin(phase) * 1.35;
		const driven = raw / (1 + Math.abs(raw) * 0.45);
		const sample = driven * env;
		left[i] = sample;
		right[i] = sample;
	}
	return { sampleRate, duration: durationSec, left, right, peak: 1 };
}

function customRecipe(pack: PackName, cue: CueName, patch: Partial<SoundRecipe>): RenderedSound {
	const base = createRecipe(pack, cue);
	return renderRecipe({ ...base, ...patch }, 44_100);
}

/** Normalizes peak to `targetPeak` and applies a 15ms cosine fade-out so tails stay silent. */
function finalize(left: Float32Array, right: Float32Array, sampleRate: number, targetPeak = 0.88): BootBuffer {
	let peak = 0;
	for (let i = 0; i < left.length; i++) {
		const a = Math.abs(left[i]!);
		const b = Math.abs(right[i]!);
		if (a > peak) peak = a;
		if (b > peak) peak = b;
	}
	const scale = peak > 0.0001 ? targetPeak / peak : 1;
	const fadeFrames = Math.min(left.length, Math.round(0.015 * sampleRate));
	const fadeStart = left.length - fadeFrames;
	let finalPeak = 0;
	for (let i = 0; i < left.length; i++) {
		let env = scale;
		if (i >= fadeStart && fadeFrames > 0) {
			const k = (i - fadeStart) / fadeFrames;
			env *= 0.5 * (1 + Math.cos(Math.PI * k));
		}
		const l = Math.max(-1, Math.min(1, left[i]! * env));
		const r = Math.max(-1, Math.min(1, right[i]! * env));
		left[i] = l;
		right[i] = r;
		const m = Math.max(Math.abs(l), Math.abs(r));
		if (m > finalPeak) finalPeak = m;
	}
	return {
		sampleRate,
		duration: left.length / sampleRate,
		left,
		right,
		peak: finalPeak,
	};
}

export function renderBootFoley(signature: Exclude<BootSoundId, "off">, sampleRate = 44_100): BootBuffer {
	if (signature === "slash") {
		// 0.42s Persona-inspired cut: diagonal paper/brush whip -> damped sub thud -> crisp mechanical latch.
		const duration = 0.42;
		const frames = Math.round(duration * sampleRate);
		const left = new Float32Array(frames);
		const right = new Float32Array(frames);

		const whip = customRecipe("cinematic", "swipe", {
			duration: 0.16,
			paper: 0.44,
			brush: 0.36,
			transient: 0.72,
			noise: 0.22,
			brightness: 0.78,
			panFrom: -0.5,
			panTo: 0.45,
			echo: 0,
		});
		const sub = renderSubImpact(sampleRate, 0.24, 64, 34, 15);
		const latch = customRecipe("mechanical", "lock", {
			duration: 0.15,
			transient: 0.82,
			wood: 0.18,
			noise: 0.1,
			echo: 0,
		});
		const tail = customRecipe("studio", "snap", {
			duration: 0.18,
			brightness: 0.58,
			echo: 0.04,
		});

		mixInto(left, right, sampleRate, { atSec: 0, gain: 0.78, sound: whip });
		mixInto(left, right, sampleRate, { atSec: 0.048, gain: 0.72, sound: sub });
		mixInto(left, right, sampleRate, { atSec: 0.155, gain: 0.82, sound: latch });
		mixInto(left, right, sampleRate, { atSec: 0.165, gain: 0.45, sound: tail });
		return finalize(left, right, sampleRate);
	}

	if (signature === "relay") {
		// 0.46s industrial power-on: heavy primary switch -> dual relay clack -> warm restrained lock.
		const duration = 0.46;
		const frames = Math.round(duration * sampleRate);
		const left = new Float32Array(frames);
		const right = new Float32Array(frames);

		const primary = customRecipe("mechanical", "press", {
			duration: 0.14,
			transient: 0.88,
			wood: 0.26,
			panFrom: -0.25,
			panTo: -0.1,
			echo: 0,
		});
		const sub = renderSubImpact(sampleRate, 0.22, 54, 32, 16);
		const secondary = customRecipe("mechanical", "toggle-on", {
			duration: 0.16,
			transient: 0.78,
			panFrom: 0.15,
			panTo: 0.25,
			echo: 0,
		});
		const settle = customRecipe("studio", "connect", {
			duration: 0.24,
			brightness: 0.48,
			echo: 0.03,
		});

		mixInto(left, right, sampleRate, { atSec: 0, gain: 0.85, sound: primary });
		mixInto(left, right, sampleRate, { atSec: 0.012, gain: 0.6, sound: sub });
		mixInto(left, right, sampleRate, { atSec: 0.095, gain: 0.8, sound: secondary });
		mixInto(left, right, sampleRate, { atSec: 0.175, gain: 0.52, sound: settle });
		return finalize(left, right, sampleRate);
	}

	// "arcade": 0.38s crisp pixel deck snap for mascot / retro themes.
	const duration = 0.38;
	const frames = Math.round(duration * sampleRate);
	const left = new Float32Array(frames);
	const right = new Float32Array(frames);

	const pop = customRecipe("arcade", "snap", {
		duration: 0.11,
		bitDepth: 12,
		transient: 0.75,
		echo: 0,
	});
	const sub = renderSubImpact(sampleRate, 0.16, 72, 42, 19);
	const lock = customRecipe("arcade", "unlock", {
		duration: 0.21,
		bitDepth: 12,
		brightness: 0.66,
		echo: 0.02,
	});

	mixInto(left, right, sampleRate, { atSec: 0, gain: 0.76, sound: pop });
	mixInto(left, right, sampleRate, { atSec: 0.01, gain: 0.48, sound: sub });
	mixInto(left, right, sampleRate, { atSec: 0.11, gain: 0.78, sound: lock });
	return finalize(left, right, sampleRate);
}
