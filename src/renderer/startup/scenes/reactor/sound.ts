import { bell, gainOf, lines, noise, room, ROOT, SIGNATURE, sweeps, up } from "../../synth.ts";
import { CUES } from "./cues.ts";

/**
 * Reactor: weight and precision. A hum in the dark, motors that run up and
 * brake, and four locks, each striking one of the four notes in metal. Then
 * the charge climbs, stops for a tenth of a second, and the ignition plays
 * the four notes together over a deep, steady tone.
 */
export function writeReactorSound(context: OfflineAudioContext): void {
	const end = context.length / context.sampleRate;
	const { spark, light, turn, locks, calibrate, charge, align, hold, ignite, sheenFrom, sheenTo, retract, clear } = CUES;

	const master = context.createDynamicsCompressor();
	master.threshold.value = -14;
	master.ratio.value = 2.5;
	master.attack.value = 0.006;
	master.release.value = 0.18;
	const last = context.createGain();
	lines(last.gain, [[0, 1], [end - 0.8, 1], [end - 0.01, 0]]);
	master.connect(last).connect(context.destination);

	// A large hall with hard walls, darker than Genesis's.
	const hall = room(context, 2.6, 29, 0.4);
	hall.connect(gainOf(context, 0.9, master));
	const wet = gainOf(context, 1, hall);
	const hiss = noise(context, end, 17);

	const burst = (at: number, length: number, level: number, type: BiquadFilterType, frequency: number, q: number, pan: number, out: AudioNode): void => {
		const source = context.createBufferSource();
		source.buffer = hiss;
		const tone = context.createBiquadFilter();
		tone.type = type;
		tone.frequency.value = frequency;
		tone.Q.value = q;
		const gain = context.createGain();
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level, at + 0.0015);
		gain.gain.setTargetAtTime(0, at + 0.002, length / 4);
		const place = context.createStereoPanner();
		place.pan.value = pan;
		source.connect(tone).connect(gain).connect(place).connect(out);
		source.start(at, at % 1);
		source.stop(at + length * 2);
	};
	/** A heavy part coming to rest: a low, short push. */
	const thump = (at: number, from: number, to: number, level: number, length: number): void => {
		const tone = context.createOscillator();
		sweeps(tone.frequency, [[at, from], [at + 0.07, to], [at + length, to * 0.86]]);
		const gain = context.createGain();
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level, at + 0.006);
		gain.gain.setTargetAtTime(0, at + 0.02, length / 4);
		tone.connect(gain).connect(master);
		tone.start(at);
		tone.stop(at + length * 1.6);
	};

	// The first pulse: two dry crackles, not evenly spaced.
	for (const [at, level] of [[spark, 0.3], [spark + 0.035, 0.16], [spark + 0.115, 0.36]] as const) {
		burst(at, 0.03, level, "bandpass", 3600, 0.8, 0.05, master);
		burst(at, 0.05, level * 0.6, "bandpass", 1500, 2, -0.05, wet);
	}

	/** Everything electrical goes through here, and is cut for the held breath. */
	const power = context.createGain();
	lines(power.gain, [[0, 1], [hold - 0.03, 1], [hold + 0.03, 0.02], [ignite, 0]]);
	power.connect(master);
	power.connect(gainOf(context, 0.25, wet));

	// The hum: mains-like, with a slow beat between its two sides.
	const hum = context.createGain();
	lines(hum.gain, [[0, 0], [spark, 0], [spark + 0.02, 0.14], [spark + 0.06, 0.02], [light, 0.03], [turn, 0.13], [calibrate, 0.16], [hold, 0.3]]);
	const humTone = context.createBiquadFilter();
	humTone.type = "lowpass";
	sweeps(humTone.frequency, [[0, 180], [turn, 240], [charge, 420], [hold, 900]]);
	hum.connect(humTone).connect(power);
	for (const [ratio, level, pan] of [[0.25, 1, 0], [0.2515, 0.8, 0.4], [0.5, 0.5, -0.4], [0.75, 0.22, 0.2]] as const) {
		const voice = context.createOscillator();
		voice.type = "sawtooth";
		voice.frequency.value = ROOT * ratio;
		const place = context.createStereoPanner();
		place.pan.value = pan;
		voice.connect(gainOf(context, level * 0.6)).connect(place).connect(hum);
		voice.start(0);
		voice.stop(ignite);
	}

	// One motor for each ring: its pitch is the ring's speed. It runs up, brakes, and stops with the lock.
	locks.forEach((lock, i) => {
		const side = i % 2 ? 0.45 : -0.45;
		const top = [150, 205, 262, 330][i]!;
		const from = turn + i * 0.03;
		const middle = from + (lock - from) * 0.45;
		const motor = context.createGain();
		lines(motor.gain, [[from, 0], [middle, 0.085], [lock - 0.09, 0.06], [lock, 0]]);
		const motorTone = context.createBiquadFilter();
		motorTone.type = "bandpass";
		motorTone.Q.value = 1.4;
		sweeps(motorTone.frequency, [[from, top * 2], [middle, top * 5], [lock, top * 2]]);
		const place = context.createStereoPanner();
		lines(place.pan, [[from, side], [lock, -side * 0.4]]);
		motor.connect(motorTone).connect(place).connect(power);
		for (const [type, ratio, level] of [["sawtooth", 1, 0.7], ["triangle", 3.02, 0.8]] as const) {
			const voice = context.createOscillator();
			voice.type = type;
			sweeps(voice.frequency, [[from, top * ratio * 0.35], [middle, top * ratio], [lock - 0.08, top * ratio * 0.7], [lock, top * ratio * 0.3]]);
			voice.connect(gainOf(context, level, motor));
			voice.start(from);
			voice.stop(lock);
		}
		// The teeth running past.
		const teeth = context.createBufferSource();
		teeth.buffer = hiss;
		const teethTone = context.createBiquadFilter();
		teethTone.type = "bandpass";
		teethTone.Q.value = 3;
		sweeps(teethTone.frequency, [[from, 700], [middle, 2300 + i * 260], [lock, 800]]);
		const teethGain = context.createGain();
		lines(teethGain.gain, [[from, 0], [middle, 0.05], [lock, 0]]);
		teeth.connect(teethTone).connect(teethGain).connect(place);
		teeth.start(from, i * 0.3);
		teeth.stop(lock);
	});

	// The locks: a latch, the weight behind it, and the ring's own note, a little higher and firmer each time.
	locks.forEach((lock, i) => {
		const pan = [-0.3, 0.3, -0.18, 0.12][i]!;
		const frequency = up(ROOT, SIGNATURE[i]!.semitones);
		burst(lock - 0.022, 0.02, 0.2, "bandpass", 4200, 1.2, pan, master);
		burst(lock, 0.05, 0.42, "bandpass", 1700 + i * 240, 1, pan, master);
		burst(lock, 0.1, 0.24, "bandpass", 620, 1.5, pan, wet);
		thump(lock, 150 - i * 6, 66 + i * 5, 0.34, 0.26);
		bell(context, master, { at: lock, frequency, length: 0.75, level: 0.12, pan, brightness: 1.7, ratio: 2.76, attack: 0.002 });
		bell(context, wet, { at: lock, frequency: frequency * 2, length: 0.9, level: 0.09, pan: -pan, brightness: 1.1, ratio: 5.4, attack: 0.002 });
	});

	// Calibration: soft ticks as the marks close, evenly spaced like the arms.
	for (let i = 0; i < 6; i++) {
		const at = calibrate + i * 0.075;
		burst(at, 0.012, 0.11, "bandpass", 5200, 3, -0.5 + i * 0.2, master);
		bell(context, wet, { at, frequency: up(ROOT * 8, [0, 7, 0, 7, 9, 16][i]!), length: 0.22, level: 0.028, pan: -0.5 + i * 0.2, brightness: 0.2, ratio: 2 });
	}

	// The charge: a tight chord that climbs an octave, beating faster and faster like the packets in the channels.
	const coil = context.createGain();
	lines(coil.gain, [[calibrate, 0], [charge, 0.12], [align, 0.3], [hold, 0.52]]);
	const coilTone = context.createBiquadFilter();
	coilTone.type = "bandpass";
	coilTone.Q.value = 0.8;
	sweeps(coilTone.frequency, [[calibrate, 260], [charge, 520], [align, 1500], [hold, 3000]]);
	const beat = context.createGain();
	const beating = context.createOscillator();
	sweeps(beating.frequency, [[calibrate, 4], [charge, 6], [align, 15], [hold, 34]]);
	beating.connect(gainOf(context, 0.42)).connect(beat.gain);
	beating.start(calibrate);
	beating.stop(ignite);
	coil.connect(coilTone).connect(beat).connect(power);
	for (const [semitones, level] of [[0, 1], [7, 0.8], [12.08, 0.6]] as const) {
		for (const side of [-1, 1]) {
			const voice = context.createOscillator();
			voice.type = "sawtooth";
			voice.detune.value = side * 8;
			const base = up(ROOT / 2, semitones);
			sweeps(voice.frequency, [[calibrate, base], [charge, base * 1.06], [align, base * 1.5], [hold, base * 2]]);
			const place = context.createStereoPanner();
			place.pan.value = side * 0.5;
			voice.connect(gainOf(context, level * 0.42)).connect(place).connect(coil);
			voice.start(calibrate);
			voice.stop(ignite);
		}
	}
	const field = context.createBufferSource();
	field.buffer = hiss;
	const fieldTone = context.createBiquadFilter();
	fieldTone.type = "bandpass";
	fieldTone.Q.value = 5;
	sweeps(fieldTone.frequency, [[charge, 900], [hold, 6200]]);
	const fieldGain = context.createGain();
	lines(fieldGain.gain, [[charge, 0], [align, 0.1], [hold, 0.26]]);
	field.connect(fieldTone).connect(fieldGain).connect(power);
	field.start(charge);
	field.stop(ignite);

	// Ignition: one clean edge, the weight under it, and air pushed outwards.
	burst(ignite, 0.016, 0.42, "highpass", 2600, 0.7, 0, master);
	burst(ignite, 0.09, 0.34, "bandpass", 900, 0.8, 0, master);
	thump(ignite, 170, 49, 0.62, 0.95);
	const wave = context.createBufferSource();
	wave.buffer = hiss;
	const waveTone = context.createBiquadFilter();
	waveTone.type = "bandpass";
	waveTone.Q.value = 0.7;
	sweeps(waveTone.frequency, [[ignite, 700], [ignite + 0.13, 3200], [ignite + 0.9, 380]]);
	const waveGain = context.createGain();
	waveGain.gain.setValueAtTime(0, ignite);
	waveGain.gain.linearRampToValueAtTime(0.24, ignite + 0.05);
	waveGain.gain.setTargetAtTime(0, ignite + 0.09, 0.2);
	wave.connect(waveTone).connect(waveGain);
	waveGain.connect(master);
	waveGain.connect(gainOf(context, 0.6, wet));
	wave.start(ignite, 0.6);

	// The four notes, close together: metal that turns to glass.
	const notes = gainOf(context, 1, master);
	notes.connect(gainOf(context, 0.8, wet));
	SIGNATURE.forEach(({ semitones, at, length }, i) => {
		const start = ignite + 0.02 + at * 0.62;
		const frequency = up(ROOT * 2, semitones);
		const pan = (i - 1.5) * 0.2;
		bell(context, notes, { at: start, frequency, length: length * 1.3, level: 0.15 + i * 0.025, pan, brightness: 1.3, ratio: 2.76, attack: 0.003 });
		bell(context, notes, { at: start, frequency: frequency / 2, length: length * 1.2, level: 0.11, pan: -pan, brightness: 0.7, ratio: 1 });
	});
	// The seven pixels lock, one after the other.
	for (let i = 0; i < 7; i++) burst(ignite + 0.13 + i * 0.03, 0.01, 0.1, "bandpass", 3000 + i * 330, 2.5, 0.1 + i * 0.06, master);

	// It runs: a deep fifth whose beat slows down until it stands still.
	const steady = context.createGain();
	lines(steady.gain, [[ignite, 0], [ignite + 0.22, 0.32], [retract, 0.26], [end - 0.15, 0]]);
	const steadyTone = context.createBiquadFilter();
	steadyTone.type = "lowpass";
	sweeps(steadyTone.frequency, [[ignite, 1500], [retract, 700], [end, 240]]);
	steady.connect(steadyTone).connect(master);
	steadyTone.connect(gainOf(context, 0.4, wet));
	for (const [semitones, level] of [[-12, 1], [-5, 0.55], [0, 0.55], [7, 0.35], [16, 0.2]] as const) {
		for (const side of [-1, 1]) {
			const voice = context.createOscillator();
			voice.type = "triangle";
			voice.frequency.value = up(ROOT, semitones);
			lines(voice.detune, [[ignite, side * 16], [retract + 0.4, side * 2]]);
			const place = context.createStereoPanner();
			place.pan.value = side * 0.55;
			voice.connect(gainOf(context, level * 0.36)).connect(place).connect(steady);
			voice.start(ignite);
			voice.stop(end);
		}
	}

	// The highlight over the logo.
	for (let i = 0; i < 5; i++) {
		const k = i / 4;
		bell(context, wet, { at: sheenFrom + 0.06 + (sheenTo - sheenFrom) * 0.8 * k, frequency: up(ROOT * 4, [16, 19, 21, 24, 28][i]!), length: 0.4, level: 0.028 * (1 - k * 0.4), pan: -0.5 + k, brightness: 0.2, ratio: 2 });
	}

	// The machine draws back: the motors once more, falling, far away.
	const away = context.createGain();
	lines(away.gain, [[retract, 0], [retract + 0.16, 0.05], [clear, 0]]);
	const awayTone = context.createBiquadFilter();
	awayTone.type = "lowpass";
	sweeps(awayTone.frequency, [[retract, 1100], [clear, 160]]);
	away.connect(awayTone);
	awayTone.connect(gainOf(context, 0.6, master));
	awayTone.connect(wet);
	for (const [ratio, side] of [[1, -0.4], [1.51, 0.4]] as const) {
		const voice = context.createOscillator();
		voice.type = "sawtooth";
		sweeps(voice.frequency, [[retract, 90 * ratio], [retract + 0.18, 170 * ratio], [clear, 48 * ratio]]);
		const place = context.createStereoPanner();
		place.pan.value = side;
		voice.connect(place).connect(away);
		voice.start(retract);
		voice.stop(clear);
	}
}
