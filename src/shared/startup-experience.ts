import { bool, clamp, isBag, pick } from "./normalize.ts";

/**
 * The animation TeezOS opens with: which one, with sound or not, how loud.
 * Shared by the main process (which opens the full-screen window), that
 * window's page and Settings. The animations themselves are in
 * src/renderer/startup/scenes, one folder each.
 */

export const STARTUP_ANIMATION_IDS = ["genesis", "reactor", "singularity", "mochi", "resonance", "overdrive"] as const;
export type StartupAnimationId = (typeof STARTUP_ANIMATION_IDS)[number];

export type StartupAnimationInfo = {
	readonly id: StartupAnimationId;
	readonly name: string;
	readonly description: string;
	/** Seconds, up to the moment the app may take over. */
	readonly duration: number;
};

export const STARTUP_ANIMATIONS: readonly StartupAnimationInfo[] = [
	{ id: "genesis", name: "Genesis", description: "A ribbon of light draws a sphere in a pearl-white room, and the logo comes out of it.", duration: 4 },
	{ id: "reactor", name: "Reactor", description: "Metal rings turn, lock into place and charge, and the logo ignites inside the machine.", duration: 5 },
	{ id: "singularity", name: "Singularity", description: "Thousands of specks fall into a single point, and burst out to become the logo.", duration: 4.5 },
	{ id: "mochi", name: "Mochi", description: "Mochi, the cat-hooded girl who lives in TeezOS, knocks on the glass, drops the logo, and catches it.", duration: 7 },
	{ id: "resonance", name: "Resonance", description: "An old screen warms up onto a dark world of glass. Four notes tune it, and the pieces become the logo.", duration: 5.2 },
	{ id: "overdrive", name: "Overdrive", description: "Five red lights, green, three gears flat out, and a racing car seen from above that burns the T into the track.", duration: 8 },
];

export type StartupSettings = {
	/** Off: no window, no rendering and no sound are ever created. */
	readonly play: boolean;
	readonly animation: StartupAnimationId;
	readonly sound: boolean;
	/** 0 to 100. */
	readonly volume: number;
};

/** Off until someone chooses it: an app should open at once unless asked for a show. */
export const DEFAULT_STARTUP: StartupSettings = { play: false, animation: "genesis", sound: true, volume: 35 };

export function normalizeStartup(value: unknown): StartupSettings {
	const raw = isBag(value) ? value : {};
	return {
		play: bool(raw["play"], DEFAULT_STARTUP.play),
		animation: pick(raw["animation"], STARTUP_ANIMATION_IDS, DEFAULT_STARTUP.animation),
		sound: bool(raw["sound"], DEFAULT_STARTUP.sound),
		volume: Math.round(clamp(raw["volume"], 0, 100, DEFAULT_STARTUP.volume)),
	};
}

export const isStartupAnimationId = (value: unknown): value is StartupAnimationId => (STARTUP_ANIMATION_IDS as readonly unknown[]).includes(value);

export const startupAnimationInfo = (id: StartupAnimationId): StartupAnimationInfo => STARTUP_ANIMATIONS.find((a) => a.id === id) ?? STARTUP_ANIMATIONS[0]!;

/** What the full-screen page is asked to play. It travels in the page's address, so the page needs no settings of its own. */
export type StartupRequest = {
	readonly animation: StartupAnimationId;
	/** 0 is silent. */
	readonly volume: number;
	/** The app's own background, where the last frame ends. */
	readonly background: string;
	/** For someone who asked the system for less motion: the logo, still. */
	readonly still: boolean;
	readonly preview: boolean;
};

const HEX = /^#[0-9a-f]{6}$/i;

export function startupQuery(request: StartupRequest): Record<string, string> {
	return {
		animation: request.animation,
		volume: String(request.volume),
		background: request.background,
		still: request.still ? "1" : "0",
		preview: request.preview ? "1" : "0",
	};
}

export function parseStartupQuery(search: string): StartupRequest {
	const query = new URLSearchParams(search);
	const animation = query.get("animation");
	const background = query.get("background") ?? "";
	const volume = Number(query.get("volume") ?? 0);
	return {
		animation: isStartupAnimationId(animation) ? animation : DEFAULT_STARTUP.animation,
		volume: Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : 0,
		background: HEX.test(background) ? background : "#050307",
		still: query.get("still") === "1",
		preview: query.get("preview") === "1",
	};
}
