import { bell, gainOf, lines, noise, room, ROOT, SIGNATURE, sweeps, up } from "../../synth.ts";
import { CUES } from "./cues.ts";

/**
 * Genesis: warm and welcoming. Air opens the room, the point of light flies
 * past from left to right, its energy climbs and starts to turn as it orbits,
 * everything holds its breath, and the four notes land on the logo.
 */
export function writeGenesisSound(context: OfflineAudioContext): void {
	const end = context.length / context.sampleRate;
	const { spark, launch, flyby, orbit, compress, release, sheenFrom, sheenTo } = CUES;

	const master = context.createDynamicsCompressor();
	master.threshold.value = -14;
	master.ratio.value = 2.5;
	master.attack.value = 0.008;
	master.release.value = 0.2;
	const last = context.createGain();
	lines(last.gain, [[0, 1], [end - 0.7, 1], [end - 0.01, 0]]);
	master.connect(last).connect(context.destination);

	const hall = room(context, 2.4, 11, 0.55);
	hall.connect(gainOf(context, 0.85, master));
	const wet = gainOf(context, 1, hall);
	const hiss = noise(context, end, 3);

	/** Everything that builds up goes through here, and stops for a moment before the release. */
	const energy = context.createGain();
	lines(energy.gain, [[0, 1], [release - 0.13, 1], [release - 0.03, 0.03], [release, 0]]);
	energy.connect(master);
	energy.connect(gainOf(context, 0.35, wet));

	// The room: a breath of air as the lights come up.
	const air = context.createBufferSource();
	air.buffer = hiss;
	const airTone = context.createBiquadFilter();
	airTone.type = "lowpass";
	sweeps(airTone.frequency, [[0, 180], [0.5, 900], [2, 700], [release, 1600]]);
	const airGain = context.createGain();
	lines(airGain.gain, [[0, 0], [0.4, 0.13], [1.6, 0.08], [release, 0.14]]);
	air.connect(airTone).connect(airGain).connect(energy);
	air.start(0);

	// The point of light wakes: two small glass notes.
	bell(context, wet, { at: spark, frequency: up(ROOT * 8, 7), length: 0.7, level: 0.11, pan: 0.15, brightness: 0.5, ratio: 3 });
	bell(context, wet, { at: spark + 0.1, frequency: up(ROOT * 8, 16), length: 0.6, level: 0.07, pan: -0.1, brightness: 0.4, ratio: 3 });

	// It flies past: a band of air that rises, passes the ear and falls.
	const pass = context.createBufferSource();
	pass.buffer = hiss;
	const passTone = context.createBiquadFilter();
	passTone.type = "bandpass";
	passTone.Q.value = 1.1;
	sweeps(passTone.frequency, [[launch, 260], [flyby, 2100], [flyby + 0.16, 1200], [orbit + 0.2, 420]]);
	const passGain = context.createGain();
	lines(passGain.gain, [[launch, 0], [flyby - 0.25, 0.17], [flyby, 0.8], [flyby + 0.14, 0.42], [orbit + 0.25, 0]]);
	const passPlace = context.createStereoPanner();
	lines(passPlace.pan, [[launch, -0.35], [flyby - 0.12, -0.7], [flyby + 0.12, 0.75], [orbit + 0.2, 0.1]]);
	pass.connect(passTone).connect(passGain).connect(passPlace).connect(energy);
	pass.start(launch, 0.4);

	// Its energy: a warm chord of three voices that climbs an octave and a half, opening as it goes.
	const climb = context.createGain();
	lines(climb.gain, [[launch - 0.1, 0], [flyby, 0.3], [orbit, 0.34], [compress, 0.46], [release - 0.1, 0.78]]);
	const climbTone = context.createBiquadFilter();
	climbTone.type = "lowpass";
	climbTone.Q.value = 0.9;
	sweeps(climbTone.frequency, [[launch - 0.1, 220], [orbit, 750], [compress, 1300], [release, 4200]]);
	// In orbit it turns around the listener, faster and faster, with the picture.
	const turn = context.createStereoPanner();
	const swell = context.createGain();
	const turning = context.createOscillator();
	sweeps(turning.frequency, [[orbit - 0.2, 1.4], [compress, 3], [release, 11]]);
	const turnDepth = context.createGain();
	lines(turnDepth.gain, [[orbit - 0.2, 0], [orbit + 0.3, 0.55], [release, 0.3]]);
	const swellDepth = context.createGain();
	lines(swellDepth.gain, [[orbit - 0.2, 0], [compress, 0.22], [release, 0.38]]);
	turning.connect(turnDepth).connect(turn.pan);
	turning.connect(swellDepth).connect(swell.gain);
	turning.start(orbit - 0.2);
	climb.connect(climbTone).connect(swell).connect(turn).connect(energy);
	for (const [semitones, level] of [[0, 1], [7, 0.7], [16, 0.45]] as const) {
		for (const detune of [-7, 6]) {
			const voice = context.createOscillator();
			voice.type = "sawtooth";
			voice.detune.value = detune;
			const base = up(ROOT / 2, semitones);
			sweeps(voice.frequency, [[launch - 0.1, base * 0.75], [flyby, base], [orbit, base * 1.12], [compress, base * 1.5], [release, base * 2.25]]);
			voice.connect(gainOf(context, level * 0.32, climb));
			voice.start(launch - 0.1);
			voice.stop(release);
		}
	}

	// The release: a soft, low push and a breath of air, not a bang.
	const push = context.createOscillator();
	sweeps(push.frequency, [[release, 118], [release + 0.16, 62], [release + 1, 49]]);
	const pushGain = context.createGain();
	pushGain.gain.setValueAtTime(0, release);
	pushGain.gain.linearRampToValueAtTime(0.36, release + 0.018);
	pushGain.gain.setTargetAtTime(0, release + 0.05, 0.23);
	push.connect(pushGain).connect(master);
	push.start(release);
	push.stop(release + 1.6);

	const breath = context.createBufferSource();
	breath.buffer = hiss;
	const breathTone = context.createBiquadFilter();
	breathTone.type = "bandpass";
	breathTone.Q.value = 0.6;
	sweeps(breathTone.frequency, [[release, 3400], [release + 0.9, 500]]);
	const breathGain = context.createGain();
	breathGain.gain.setValueAtTime(0, release);
	breathGain.gain.linearRampToValueAtTime(0.24, release + 0.03);
	breathGain.gain.setTargetAtTime(0, release + 0.05, 0.2);
	breath.connect(breathTone).connect(breathGain);
	breathGain.connect(master);
	breathGain.connect(gainOf(context, 0.5, wet));
	breath.start(release, 1);

	// The signature: struck glass over a felt piano's body.
	const notes = gainOf(context, 1, master);
	notes.connect(gainOf(context, 0.75, wet));
	SIGNATURE.forEach(({ semitones, at, length }, i) => {
		const start = release + 0.03 + at;
		const frequency = up(ROOT * 2, semitones);
		const pan = (i - 1.5) * 0.16;
		bell(context, notes, { at: start, frequency, length: length * 1.15, level: 0.17 + i * 0.03, pan, brightness: 0.8, ratio: 1 });
		bell(context, notes, { at: start, frequency: frequency * 2, length: length * 0.7, level: 0.085, pan: -pan, brightness: 0.55, ratio: 3.5 });
	});

	// What it lands on: a held chord that opens and lets go.
	const pad = context.createGain();
	lines(pad.gain, [[release, 0], [release + 0.4, 0.13], [release + 0.9, 0.12], [end - 0.1, 0]]);
	const padTone = context.createBiquadFilter();
	padTone.type = "lowpass";
	sweeps(padTone.frequency, [[release, 400], [release + 0.6, 1900], [end, 500]]);
	pad.connect(padTone).connect(master);
	padTone.connect(gainOf(context, 0.5, wet));
	for (const semitones of [0, 7, 14, 16, 19]) {
		for (const detune of [-5, 5]) {
			const voice = context.createOscillator();
			voice.type = "triangle";
			voice.detune.value = detune + semitones * 0.2;
			voice.frequency.value = up(ROOT, semitones);
			const place = context.createStereoPanner();
			place.pan.value = detune / 9;
			voice.connect(gainOf(context, 0.3)).connect(place).connect(pad);
			voice.start(release);
			voice.stop(end);
		}
	}

	// The highlight crossing the logo: a trail of tiny bells going up, barely there.
	const steps = [28, 31, 33, 36, 40, 43];
	steps.forEach((semitones, i) => {
		const k = i / (steps.length - 1);
		bell(context, wet, { at: sheenFrom + 0.12 + (sheenTo - sheenFrom) * 0.8 * k, frequency: up(ROOT * 2, semitones), length: 0.4, level: 0.035 * (1 - k * 0.4), pan: -0.6 + 1.2 * k, brightness: 0.2, ratio: 2 });
	});
}
