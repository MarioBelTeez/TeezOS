import { bell, gainOf, lines, noise, room, ROOT, SIGNATURE, sweeps, up } from "../../synth.ts";
import { seededRandom } from "../../timeline.ts";
import { CUES } from "./cues.ts";

/** Notes the specks may ring on: the signature's own, over three octaves. */
const GRAINS = [0, 7, 9, 12, 16, 19, 21, 24, 28, 31, 33, 36];

/**
 * Singularity: vast, then nothing, then one blow. Specks ring far apart in
 * the deep, are drawn in and turn around the listener, and are sucked into a
 * single point. Two tenths of a second of silence. Then the lowest sound of
 * the three animations, and the four notes grow out of it as crystal while
 * the specks land.
 */
export function writeSingularitySound(context: OfflineAudioContext): void {
	const end = context.length / context.sampleRate;
	const { wake, pull, vortex, collapse, point, burst, gather, solid, sheenFrom, sheenTo } = CUES;
	const random = seededRandom(0x53494e47);

	const master = context.createDynamicsCompressor();
	master.threshold.value = -13;
	master.ratio.value = 2.5;
	master.attack.value = 0.008;
	master.release.value = 0.22;
	const last = context.createGain();
	lines(last.gain, [[0, 1], [end - 0.9, 1], [end - 0.01, 0]]);
	master.connect(last).connect(context.destination);

	const hiss = noise(context, end, 41);
	const filtered = (type: BiquadFilterType, q: number, from: number, to: number, offset: number): { tone: BiquadFilterNode; gain: GainNode } => {
		const source = context.createBufferSource();
		source.buffer = hiss;
		source.loop = true;
		const tone = context.createBiquadFilter();
		tone.type = type;
		tone.Q.value = q;
		const gain = gainOf(context, 0);
		source.connect(tone).connect(gain);
		source.start(from, offset);
		source.stop(to);
		return { tone, gain };
	};

	/** All that falls in. Its room falls in with it: at the point there is nothing left, not even an echo. */
	const falling = context.createGain();
	lines(falling.gain, [[0, 1], [point - 0.05, 1], [point, 0]]);
	falling.connect(master);
	const deep = room(context, 2.8, 53, 0.35);
	deep.connect(gainOf(context, 0.9, falling));
	const far = gainOf(context, 1, deep);
	/** The room after the burst. */
	const bright = room(context, 2.8, 71, 0.75);
	bright.connect(gainOf(context, 0.9, master));
	const wet = gainOf(context, 1, bright);

	// The deep: two slow tones, almost felt more than heard, sinking as space bends.
	const deepTone = context.createGain();
	lines(deepTone.gain, [[0, 0], [wake, 0], [pull, 0.17], [collapse, 0.26], [point, 0.4]]);
	const deepFilter = context.createBiquadFilter();
	deepFilter.type = "lowpass";
	sweeps(deepFilter.frequency, [[0, 130], [vortex, 230], [collapse, 330], [point, 1100]]);
	deepTone.connect(deepFilter).connect(falling);
	for (const [ratio, side] of [[0.25, -0.5], [0.2525, 0.5], [0.375, 0], [0.5, -0.2]] as const) {
		const voice = context.createOscillator();
		voice.type = "sawtooth";
		sweeps(voice.frequency, [[0, ROOT * ratio], [pull, ROOT * ratio], [collapse, ROOT * ratio * 0.84], [point, ROOT * ratio * 1.5]]);
		const place = context.createStereoPanner();
		place.pan.value = side;
		voice.connect(gainOf(context, ratio === 0.5 ? 0.25 : 0.55)).connect(place).connect(deepTone);
		voice.start(0);
		voice.stop(point);
	}
	const air = filtered("bandpass", 0.7, 0, point, 0);
	sweeps(air.tone.frequency, [[0, 300], [pull, 520], [collapse, 700], [point, 900]]);
	lines(air.gain.gain, [[0, 0], [0.4, 0.07], [collapse, 0.1], [point, 0.05]]);
	air.gain.connect(far);

	// The specks: single grains, sparse at first, then a stream. They come nearer, and turn with the vortex.
	const count = 150;
	for (let i = 0; i < count; i++) {
		const k = (i + random() * 0.8) / count;
		// More and more of them: half fall in the last third.
		const at = wake + (point - 0.12 - wake) * k ** 0.62;
		const near = (at - wake) / (point - wake);
		const turn = at < pull ? random() * 2 - 1 : Math.sin(3 + 5.2 * (at - pull) ** 1.9);
		const step = GRAINS[Math.floor(random() * GRAINS.length)]!;
		const glide = context.createOscillator();
		const frequency = up(ROOT * 4, step - (at > collapse ? 12 * (at - collapse) : 0));
		// Each is pulled down as it passes, more so near the end.
		sweeps(glide.frequency, [[at, frequency], [at + 0.22, frequency * (1 - 0.32 * near * near)]]);
		const gain = context.createGain();
		const level = (0.012 + 0.03 * near) * (0.4 + 0.6 * random());
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level, at + 0.004);
		gain.gain.setTargetAtTime(0, at + 0.006, 0.02 + 0.05 * (1 - near));
		const place = context.createStereoPanner();
		place.pan.value = Math.max(-1, Math.min(1, turn * 0.85));
		glide.connect(gain).connect(place);
		place.connect(gainOf(context, 0.35 + 0.65 * near, falling));
		place.connect(gainOf(context, 1.5 - near, far));
		glide.start(at);
		glide.stop(at + 0.4);
	}

	// The vortex: air going around the listener, faster and faster.
	const swirl = filtered("bandpass", 1.6, pull, point, 1.3);
	sweeps(swirl.tone.frequency, [[pull, 240], [vortex, 520], [collapse, 900], [point, 4200]]);
	lines(swirl.gain.gain, [[pull, 0], [vortex, 0.16], [collapse, 0.26], [point - 0.12, 0.5], [point, 0.1]]);
	const around = context.createStereoPanner();
	const spin = context.createOscillator();
	sweeps(spin.frequency, [[pull, 0.6], [vortex, 1.3], [collapse, 2.6], [point, 11]]);
	spin.connect(gainOf(context, 0.8)).connect(around.pan);
	spin.start(pull);
	spin.stop(point);
	const swell = context.createGain();
	spin.connect(gainOf(context, 0.3)).connect(swell.gain);
	swirl.gain.connect(swell).connect(around).connect(falling);

	// Gravity: a chord whose notes start apart and are bent into one.
	const tension = context.createGain();
	lines(tension.gain, [[vortex, 0], [collapse, 0.1], [2.45, 0.24], [point - 0.04, 0.6]]);
	const tensionTone = context.createBiquadFilter();
	tensionTone.type = "lowpass";
	tensionTone.Q.value = 2;
	sweeps(tensionTone.frequency, [[vortex, 300], [collapse, 600], [2.45, 1500], [point, 6000]]);
	tension.connect(tensionTone).connect(falling);
	for (const [semitones, side] of [[0, 0], [1.02, -0.7], [6.1, 0.7], [11.05, -0.35], [13.9, 0.35]] as const) {
		const voice = context.createOscillator();
		voice.type = "sawtooth";
		sweeps(voice.frequency, [[vortex, up(ROOT / 2, semitones)], [collapse, up(ROOT / 2, semitones * 0.92)], [point, ROOT * 1.5]]);
		const place = context.createStereoPanner();
		lines(place.pan, [[vortex, side], [collapse, side], [point, 0]]);
		voice.connect(gainOf(context, 0.24)).connect(place).connect(tension);
		voice.start(vortex);
		voice.stop(point);
	}

	// The suction: a struck note and its room, played backwards, cut at the point.
	const suck = filtered("bandpass", 0.8, 2.15, point, 0.7);
	sweeps(suck.tone.frequency, [[2.15, 260], [2.6, 900], [point, 5200]]);
	suck.gain.gain.setValueAtTime(0.004, 2.15);
	suck.gain.gain.exponentialRampToValueAtTime(0.85, point - 0.012);
	suck.gain.connect(master);
	suck.gain.gain.linearRampToValueAtTime(0, point);

	// Nothing: one thread of sound, so thin that the silence is heard around it.
	const thread = context.createOscillator();
	thread.frequency.value = up(ROOT * 16, 7);
	const threadGain = context.createGain();
	lines(threadGain.gain, [[point - 0.01, 0], [point + 0.01, 0.01], [burst - 0.03, 0.002], [burst, 0]]);
	thread.connect(threadGain).connect(master);
	thread.start(point - 0.01);
	thread.stop(burst);

	// The blow: lower and longer than anything before it.
	for (const [from, to, level, length] of [[150, 41, 0.8, 1.5], [96, 61, 0.3, 0.9]] as const) {
		const tone = context.createOscillator();
		sweeps(tone.frequency, [[burst, from], [burst + 0.11, to], [burst + length, to * 0.85]]);
		const gain = context.createGain();
		gain.gain.setValueAtTime(0, burst);
		gain.gain.linearRampToValueAtTime(level, burst + 0.008);
		gain.gain.setTargetAtTime(0, burst + 0.06, length / 4.4);
		tone.connect(gain).connect(master);
		tone.start(burst);
		tone.stop(burst + length * 1.4);
	}
	const edge = filtered("lowpass", 0.6, burst, burst + 0.3, 0.2);
	edge.tone.frequency.value = 2400;
	lines(edge.gain.gain, [[burst, 0], [burst + 0.003, 0.4], [burst + 0.03, 0.12], [burst + 0.26, 0]]);
	edge.gain.connect(master);
	// The wave going out, past both ears.
	for (const side of [-1, 1]) {
		const wave = filtered("bandpass", 0.8, burst, end, side > 0 ? 0.9 : 2.1);
		sweeps(wave.tone.frequency, [[burst, 420], [burst + 0.14, 3600], [burst + 1.2, 300]]);
		lines(wave.gain.gain, [[burst, 0], [burst + 0.08, 0.26], [burst + 0.35, 0.1], [burst + 1.3, 0]]);
		const place = context.createStereoPanner();
		lines(place.pan, [[burst, 0], [burst + 0.35, side]]);
		wave.gain.connect(place);
		place.connect(master);
		place.connect(gainOf(context, 0.5, wet));
	}

	// The specks come home: a shower of small crystals that thins out as the logo closes.
	for (let i = 0; i < 64; i++) {
		const k = (i + random()) / 64;
		const at = gather + (solid - gather) * k ** 0.85;
		const step = GRAINS[Math.min(GRAINS.length - 1, Math.floor((0.25 + 0.75 * k) * GRAINS.length * (0.6 + 0.4 * random())))]!;
		bell(context, wet, { at, frequency: up(ROOT * 4, step), length: 0.28, level: 0.02 * (1.1 - 0.5 * k), pan: (random() * 2 - 1) * (1 - 0.7 * k), brightness: 0.3, ratio: 3 });
	}

	// The four notes as crystal, each with its fifth ringing above it.
	const notes = gainOf(context, 1, master);
	notes.connect(gainOf(context, 1, wet));
	SIGNATURE.forEach(({ semitones, at, length }, i) => {
		const start = burst + 0.06 + at * 1.15;
		const frequency = up(ROOT * 2, semitones);
		const pan = (i - 1.5) * 0.12;
		bell(context, notes, { at: start, frequency, length: length * 1.6, level: 0.13 + i * 0.03, pan, brightness: 0.9, ratio: 3.5, attack: 0.004 });
		bell(context, notes, { at: start + 0.012, frequency: frequency * 2, length: length * 1.2, level: 0.06, pan: -pan, brightness: 0.5, ratio: 2.76 });
		bell(context, notes, { at: start, frequency: frequency / 2, length: length * 1.4, level: 0.09, pan, brightness: 0.4, ratio: 1 });
	});

	// What is left: a wide chord that opens out of the blow and lets go.
	const rest = context.createGain();
	lines(rest.gain, [[burst, 0], [burst + 0.5, 0.18], [sheenTo, 0.15], [end - 0.15, 0]]);
	const restTone = context.createBiquadFilter();
	restTone.type = "lowpass";
	sweeps(restTone.frequency, [[burst, 260], [solid, 2100], [end, 420]]);
	rest.connect(restTone).connect(master);
	restTone.connect(gainOf(context, 0.6, wet));
	for (const [semitones, level] of [[-12, 0.9], [-5, 0.5], [4, 0.4], [7, 0.45], [14, 0.32], [16, 0.32]] as const) {
		for (const side of [-1, 1]) {
			const voice = context.createOscillator();
			voice.type = "triangle";
			voice.detune.value = side * 6;
			voice.frequency.value = up(ROOT, semitones);
			const place = context.createStereoPanner();
			place.pan.value = side * 0.7;
			voice.connect(gainOf(context, level * 0.4)).connect(place).connect(rest);
			voice.start(burst);
			voice.stop(end);
		}
	}

	// The highlight over the logo.
	for (let i = 0; i < 6; i++) {
		const k = i / 5;
		bell(context, wet, { at: sheenFrom + 0.05 + (sheenTo - sheenFrom) * 0.8 * k, frequency: up(ROOT * 4, [16, 19, 24, 28, 31, 36][i]!), length: 0.45, level: 0.026 * (1 - k * 0.4), pan: -0.6 + 1.2 * k, brightness: 0.2, ratio: 2 });
	}
}
