/**
 * Shared sound settings and sonic personality metadata.
 *
 * UI cues run through `uisfx` (MIT code, CC0 audio) and startup intros use
 * multi-layered physical foley in `src/renderer/audio/boot-foley.ts` — never
 * raw 3-sine-wave chimes. Kept pure here so main's settings store and the
 * renderer share one source of truth without pulling audio code into startup.
 */

export const SOUND_PACK_IDS = ["off", "mechanical", "cinematic", "studio", "scifi", "arcade", "minimal"] as const;
export type SoundPackId = (typeof SOUND_PACK_IDS)[number];

export const DEFAULT_SOUND_PACK: SoundPackId = "mechanical";

export const SOUND_PACK_OPTIONS: readonly { readonly id: SoundPackId; readonly label: string; readonly hint: string }[] = [
	{ id: "off", label: "Off", hint: "Mute interface sound effects" },
	{ id: "mechanical", label: "Mechanical", hint: "Crisp switches, relays, and firm detents" },
	{ id: "cinematic", label: "Cinematic", hint: "Deep impacts and polished tails" },
	{ id: "studio", label: "Studio", hint: "Tactile editing precision with warm restraint" },
	{ id: "scifi", label: "Sci-Fi", hint: "Clean digital pings and restrained shimmer" },
	{ id: "arcade", label: "Arcade", hint: "Chunky pixel snaps for the Live Map" },
	{ id: "minimal", label: "Minimal", hint: "Dry, short, almost invisible ticks" },
];

export const BOOT_SOUND_IDS = ["off", "slash", "relay", "arcade"] as const;
export type BootSoundId = (typeof BOOT_SOUND_IDS)[number];

export const DEFAULT_BOOT_SOUND: BootSoundId = "slash";

export const BOOT_SOUND_OPTIONS: readonly { readonly id: BootSoundId; readonly label: string; readonly hint: string }[] = [
	{ id: "off", label: "Off", hint: "Silent startup" },
	{ id: "slash", label: "BelTeez Slash", hint: "Sharp paper-cut whip, tight sub thud, and mechanical latch (~0.42s)" },
	{ id: "relay", label: "Hardware Relay", hint: "Dual solenoid clack with a warm studio lock (~0.46s)" },
	{ id: "arcade", label: "Pixel Deck", hint: "12-bit tactile snap and crisp fourth lock (~0.38s)" },
];

export const DEFAULT_SOUND_VOLUME = 65;
