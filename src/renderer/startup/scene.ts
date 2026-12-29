import type { StartupAnimationId } from "../../shared/startup-experience.ts";
import type { Quality } from "./quality.ts";

/**
 * What every startup animation provides. The player (player.ts) owns the
 * clock, the canvas, the sound's playback, skipping and cleaning up; an
 * animation only draws one moment and writes one sound.
 */

export type SceneOptions = {
	readonly canvas: HTMLCanvasElement;
	readonly quality: Quality;
	/** The app's background, "#rrggbb": the last frame is the logo on exactly this colour. */
	readonly background: string;
};

export interface StartupScene {
	/** Build everything and compile the shaders, so the first frame costs no more than the others. */
	prepare(): Promise<void>;
	/** CSS pixels, and device pixels per CSS pixel (already limited by the quality). */
	resize(width: number, height: number, pixelRatio: number): void;
	/**
	 * Draw the moment `t`, in seconds. Only `t` counts: never the previous
	 * call, the real time or Math.random. After the duration it is called with
	 * later times while the app is still loading: the logo stays, barely alive.
	 */
	draw(t: number): void;
	/** Free every buffer, texture, material and render target. */
	dispose(): void;
}

export type StartupAnimation = {
	readonly id: StartupAnimationId;
	/** The sound's length, its tail included; the visual duration is in shared/startup-experience.ts. */
	readonly soundSeconds: number;
	readonly createScene: (options: SceneOptions) => StartupScene;
	/** Builds the whole sound in the context, starting at 0; it is rendered once, ahead of time. */
	readonly writeSound: (context: OfflineAudioContext) => void;
};
