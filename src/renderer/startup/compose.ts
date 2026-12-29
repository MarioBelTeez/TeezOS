import type { StartupAnimationId } from "../../shared/startup-experience.ts";
import { writeGenesisSound } from "./scenes/genesis/sound.ts";
import { writeReactorSound } from "./scenes/reactor/sound.ts";
import { writeSingularitySound } from "./scenes/singularity/sound.ts";

/** Development only: makes the animations' sounds from their code. The app ships the result (scenes/<name>/sound.ogg). */

const RATE = 48_000;
/** The loudest sample, a little under full scale. */
const PEAK = 0.84;

/** Each sound's length, its tail included, and what writes it into a context, starting at 0. */
const SOUNDS: Readonly<Record<StartupAnimationId, readonly [seconds: number, write: (context: OfflineAudioContext) => void]>> = {
	genesis: [4.6, writeGenesisSound],
	reactor: [5.7, writeReactorSound],
	singularity: [5.4, writeSingularitySound],
};

export async function composeSound(id: StartupAnimationId): Promise<AudioBuffer> {
	const [seconds, write] = SOUNDS[id];
	const context = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
	write(context);
	const buffer = await context.startRendering();
	let peak = 0;
	for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
	if (peak > 0.0001) for (let c = 0; c < buffer.numberOfChannels; c++) buffer.getChannelData(c).forEach((v, i, data) => (data[i] = (v / peak) * PEAK));
	return buffer;
}
