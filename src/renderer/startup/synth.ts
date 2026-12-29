import { seededRandom } from "./timeline.ts";

/**
 * The instruments the startup sounds are made of. Every sound is synthesised
 * here, from oscillators and seeded noise: no samples, and the same result
 * every time.
 */

/**
 * TeezOS's four notes, as semitones above a root, and when each one falls: up
 * a fifth, a step, and a fifth again. Each animation plays them its own way.
 */
export const SIGNATURE = [
	{ semitones: 0, at: 0, length: 0.7 },
	{ semitones: 7, at: 0.115, length: 0.8 },
	{ semitones: 9, at: 0.23, length: 0.9 },
	{ semitones: 16, at: 0.42, length: 1.5 },
] as const;

/** G3: the note all three animations are built on. */
export const ROOT = 196;

export const up = (frequency: number, semitones: number): number => frequency * 2 ** (semitones / 12);

export function noise(context: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
	const buffer = context.createBuffer(2, Math.ceil(seconds * context.sampleRate), context.sampleRate);
	for (let c = 0; c < 2; c++) {
		const random = seededRandom(seed + c * 977);
		const data = buffer.getChannelData(c);
		for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
	}
	return buffer;
}

/** A room: noise dying away, its high end faster than its low end. */
export function room(context: BaseAudioContext, seconds: number, seed: number, brightness = 0.5): ConvolverNode {
	const rate = context.sampleRate;
	const buffer = context.createBuffer(2, Math.ceil(seconds * rate), rate);
	for (let c = 0; c < 2; c++) {
		const random = seededRandom(seed + c * 7919);
		const data = buffer.getChannelData(c);
		let low = 0;
		for (let i = 0; i < data.length; i++) {
			const x = i / data.length;
			// One-pole low-pass, closing as the tail gets older.
			const open = brightness * (1 - x) ** 2 + 0.02;
			low += ((random() * 2 - 1) - low) * open;
			// The first milliseconds rise, so there is no click in front of the tail.
			data[i] = low * Math.min(1, i / (0.012 * rate)) * (1 - x) ** 3;
		}
	}
	const convolver = context.createConvolver();
	convolver.buffer = buffer;
	return convolver;
}

export type Point = readonly [at: number, value: number];

/** Straight lines through the points. */
export function lines(param: AudioParam, points: readonly Point[]): void {
	points.forEach(([at, value], i) => (i === 0 ? param.setValueAtTime(value, at) : param.linearRampToValueAtTime(value, at)));
}

/** The same with even steps for the ear: for pitch and filter sweeps. Values stay above 0. */
export function sweeps(param: AudioParam, points: readonly Point[]): void {
	points.forEach(([at, value], i) => (i === 0 ? param.setValueAtTime(value, at) : param.exponentialRampToValueAtTime(value, at)));
}

export type Voice = {
	readonly at: number;
	readonly frequency: number;
	readonly length: number;
	readonly level: number;
	readonly pan?: number;
	/** 0 is a pure tone, 3 already a hard bell. */
	readonly brightness?: number;
	/** The overtone's frequency over the note's: whole numbers are warm, others metallic. */
	readonly ratio?: number;
	readonly attack?: number;
};

/** A struck note: one tone bent by another, whose effect dies away first, so it starts bright and ends pure. */
export function bell(context: BaseAudioContext, out: AudioNode, voice: Voice): void {
	const { at, frequency, length, level, pan = 0, brightness = 1, ratio = 2, attack = 0.006 } = voice;
	const end = at + length;
	const tone = context.createOscillator();
	tone.frequency.value = frequency;
	const overtone = context.createOscillator();
	overtone.frequency.value = frequency * ratio;
	const bend = context.createGain();
	sweeps(bend.gain, [[at, Math.max(0.01, frequency * ratio * brightness)], [at + length * 0.45, 0.01]]);
	overtone.connect(bend).connect(tone.frequency);
	const gain = context.createGain();
	gain.gain.setValueAtTime(0, at);
	gain.gain.linearRampToValueAtTime(level, at + attack);
	gain.gain.setTargetAtTime(0, at + attack, length / 4.5);
	const place = context.createStereoPanner();
	place.pan.value = pan;
	tone.connect(gain).connect(place).connect(out);
	for (const node of [tone, overtone]) {
		node.start(at);
		node.stop(end + length * 0.4);
	}
}

export function gainOf(context: BaseAudioContext, value: number, out?: AudioNode): GainNode {
	const gain = context.createGain();
	gain.gain.value = value;
	if (out) gain.connect(out);
	return gain;
}
