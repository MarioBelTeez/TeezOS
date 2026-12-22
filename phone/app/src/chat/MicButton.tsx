import type { ReactNode } from "react";
import type { DictationState } from "../voice.ts";

/**
 * The hold-to-talk button, beside Send. Press and hold to record, let go to
 * turn it into text. Pointer capture keeps the recording going when the
 * thumb slides off the button; only lifting it (or the system taking the
 * touch away) stops it.
 */

type Props = {
	state: DictationState;
	disabled?: boolean;
	onPress: () => void;
	onRelease: () => void;
};

export function MicButton({ state, disabled = false, onPress, onRelease }: Props): ReactNode {
	const recording = state.phase === "recording" || state.phase === "starting";
	const busy = state.phase === "transcribing";
	return (
		<button
			type="button"
			aria-label={recording ? "Recording: let go to stop" : busy ? "Turning speech into text" : "Hold to dictate"}
			aria-pressed={recording}
			disabled={disabled || busy}
			className={`hold h-11 min-w-14 shrink-0 border px-3 font-display text-[20px] tracking-wider ${recording ? "mic-live border-red bg-red/25 text-red-hot" : "border-border text-text active:bg-surface-2"}`}
			onPointerDown={(event) => {
				event.preventDefault();
				event.currentTarget.setPointerCapture(event.pointerId);
				onPress();
			}}
			onPointerUp={onRelease}
			onPointerCancel={onRelease}
			onLostPointerCapture={onRelease}
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				// Keyboard: Space or Enter held down records too.
				if ((event.key === " " || event.key === "Enter") && !event.repeat) {
					event.preventDefault();
					onPress();
				}
			}}
			onKeyUp={(event) => {
				if (event.key === " " || event.key === "Enter") onRelease();
			}}
		>
			{busy ? "…" : recording ? "● Rec" : "Mic"}
		</button>
	);
}

/** The line above the composer: what the recorder is doing, or why it could not. */
export function DictationStatus({ state }: { state: DictationState }): ReactNode {
	const text =
		state.phase === "starting"
			? "Opening the microphone…"
			: state.phase === "recording"
				? "Listening… let go when you're done."
				: state.phase === "transcribing"
					? "Turning it into text…"
					: (state.error ?? state.hint);
	if (!text) return null;
	return (
		<p role="status" className={`pb-1 text-[14px] ${state.error ? "text-amber" : state.phase === "recording" ? "text-red-hot" : "text-muted"}`}>
			{text}
		</p>
	);
}
