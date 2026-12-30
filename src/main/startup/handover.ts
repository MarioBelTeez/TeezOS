/**
 * When the full-screen animation gives way to the app. Pure, so every order of
 * events is tested: the animation can end before the app is ready or after,
 * be skipped, fail, or never start.
 */

export type HandoverState = {
	/** The animation has reached its last pose, or was skipped. */
	readonly over: boolean;
	readonly skipped: boolean;
	/** The app behind has drawn its interface. */
	readonly ready: boolean;
};

export const HANDOVER_START: HandoverState = { over: false, skipped: false, ready: false };

/** "play": let it run. "hold": the still logo until the app is there. "leave": fade out now. */
export type HandoverStep = "play" | "hold" | "leave";

export function handoverStep(state: HandoverState): HandoverStep {
	if (!state.over) return "play";
	return state.ready ? "leave" : "hold";
}

/** The page has this long to show its first frame. */
export const START_LIMIT_MS = 4_000;
/** After the animation's own length, everything else included, the app shows whatever happened. */
export const HOLD_LIMIT_MS = 8_000;

export const FADE_MS = { end: 420, skip: 260 } as const;

/** The window's opacity `elapsed` milliseconds into its fade: soft at both ends. */
export function fadeOpacity(elapsed: number, duration: number): number {
	const k = Math.min(1, Math.max(0, elapsed / duration));
	return 1 - k * k * (3 - 2 * k);
}

/** One line for the log: how smoothly it ran. `frames` are the times between frames. */
export function frameReport(frames: readonly number[]): string {
	const sorted = frames.filter((f) => Number.isFinite(f) && f >= 0).sort((a, b) => a - b);
	if (sorted.length < 2) return "no frames measured";
	const at = (k: number): string => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * k))]!.toFixed(1);
	return `${sorted.length} frames, median ${at(0.5)} ms, 95 % under ${at(0.95)} ms, longest ${at(1)} ms`;
}
