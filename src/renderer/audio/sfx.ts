import { createUISFX, type CueName, type PackName, type PlayOptions, type PlayingSFX, type UISFXPlayer } from "uisfx";
import {
	DEFAULT_BOOT_SOUND,
	DEFAULT_SOUND_PACK,
	DEFAULT_SOUND_VOLUME,
	type BootSoundId,
	type SoundPackId,
} from "../../shared/sound.ts";
import { useSettings } from "../state/settings.ts";
import { renderBootFoley, type BootBuffer } from "./boot-foley.ts";

/**
 * Central lazy-loaded audio kit for TeezOS (`import("../audio/sfx.ts")`).
 *
 * Every component and startup animation goes through `playSfx` or
 * `playBootSound` instead of creating its own `AudioContext`, so the user's
 * pack and volume in Settings → General → Sound always govern playback.
 */

let sharedContext: AudioContext | null = null;
let player: UISFXPlayer | null = null;
const bootCache = new Map<Exclude<BootSoundId, "off">, BootBuffer>();

function currentSoundSettings(): { readonly pack: SoundPackId; readonly boot: BootSoundId; readonly volume: number } {
	const layout = useSettings.getState().settings?.layout;
	return {
		pack: layout?.soundPack ?? DEFAULT_SOUND_PACK,
		boot: layout?.bootSound ?? DEFAULT_BOOT_SOUND,
		volume: (layout?.soundVolume ?? DEFAULT_SOUND_VOLUME) / 100,
	};
}

function getAudioContext(): AudioContext | null {
	if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
	sharedContext ??= new window.AudioContext();
	if (sharedContext.state === "suspended") {
		void sharedContext.resume().catch(() => undefined);
	}
	return sharedContext;
}

function ensurePlayer(pack: Exclude<SoundPackId, "off">, volume: number): UISFXPlayer | null {
	const context = getAudioContext();
	if (!context) return null;
	if (!player) {
		player = createUISFX({
			pack: pack as PackName,
			volume,
			enabled: true,
			context,
		});
	} else {
		if (player.getPack() !== pack) player.setPack(pack as PackName);
		if (Math.abs(player.getVolume() - volume) > 0.005) player.setVolume(volume);
		if (!player.isEnabled()) player.setEnabled(true);
	}
	void player.unlock().catch(() => undefined);
	return player;
}

/**
 * Play one of `uisfx`'s 78 semantic interface cues (`"press"`, `"snap"`,
 * `"open"`, `"close"`, `"success"`, `"error"`, `"notification"`, `"wake"`, …).
 * Pass `packOverride` only for live previews in Settings.
 */
export function playSfx(
	cue: CueName,
	options?: PlayOptions & { readonly packOverride?: Exclude<SoundPackId, "off"> },
): PlayingSFX | null {
	const { pack, volume } = currentSoundSettings();
	const activePack = options?.packOverride ?? pack;
	if (activePack === "off" || volume <= 0) return null;
	const instance = ensurePlayer(activePack, volume);
	if (!instance) return null;
	return instance.play(cue, options);
}

/** Pre-render cues on idle so first playback has zero synthesis latency. */
export async function preloadSfx(cues?: readonly CueName[]): Promise<void> {
	const { pack, volume } = currentSoundSettings();
	if (pack === "off" || volume <= 0) return;
	const instance = ensurePlayer(pack, volume);
	if (instance) await instance.preload(cues);
}

/**
 * Play the multi-layered startup boot foley (`"slash"`, `"relay"`, `"arcade"`).
 * Pass `bootOverride` to audition a signature in Settings even when startup
 * sound is currently set to `"off"`.
 */
export function playBootSound(bootOverride?: Exclude<BootSoundId, "off">): { stop: () => void } | null {
	const { boot, volume } = currentSoundSettings();
	const chosen = bootOverride ?? boot;
	const effectiveVolume = bootOverride && volume <= 0 ? 0.65 : volume;
	if (chosen === "off" || effectiveVolume <= 0) return null;

	const context = getAudioContext();
	if (!context) return null;

	let pcm = bootCache.get(chosen);
	if (!pcm) {
		pcm = renderBootFoley(chosen, 44_100);
		bootCache.set(chosen, pcm);
	}

	const buffer = context.createBuffer(2, pcm.left.length, pcm.sampleRate);
	buffer.getChannelData(0).set(pcm.left);
	buffer.getChannelData(1).set(pcm.right);

	const source = context.createBufferSource();
	source.buffer = buffer;
	const gain = context.createGain();
	gain.gain.value = Math.max(0, Math.min(1, effectiveVolume));
	source.connect(gain);
	gain.connect(context.destination);
	source.start();

	return {
		stop: () => {
			try {
				source.stop();
			} catch {
				// Already ended.
			}
		},
	};
}

export function stopAllSfx(): void {
	player?.stopAll();
}

export type { CueName, PackName, PlayOptions, PlayingSFX };
