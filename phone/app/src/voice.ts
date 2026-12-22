import type { DraftStorage } from "./draft.ts";

/**
 * Dictation on the phone: hold the mic button, talk, let go. The recording
 * goes to the phone server (`POST /api/transcribe`), which has Whisper on
 * Groq turn it into text; the text lands in the message box (or, with
 * "Send after dictation" on, goes straight out).
 *
 * This file is the part with no browser in it: which format to record, what
 * the states are, what to say when the microphone is refused.
 */

/** iOS Safari records AAC in MP4; Chrome and Firefox record Opus in WebM or Ogg. Whisper reads all of them. */
export const RECORDING_TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"] as const;
/** Shorter than this is a tap, not a recording. */
export const MIN_RECORD_MS = 500;
/** A recording stops by itself after this long. */
export const MAX_RECORD_MS = 5 * 60_000;
/** Same cap as the server's. */
export const MAX_RECORDING_BYTES = 10 * 1024 * 1024;

export const HOLD_HINT = "Hold the mic button while you talk, then let go.";
export const MIC_READY = "Microphone ready. Hold the mic button while you talk.";
export const NO_RECORDER = "This browser can't record audio here. Use the keyboard's own dictation instead.";

/**
 * The type to ask MediaRecorder for: the first one it supports, "" to let it
 * choose (a browser without isTypeSupported), or null when none will do.
 */
export function pickRecordingType(isTypeSupported: ((type: string) => boolean) | undefined): string | null {
	if (!isTypeSupported) return "";
	return RECORDING_TYPES.find((type) => isTypeSupported(type)) ?? null;
}

/** What to tell the user when getUserMedia or the recorder fails. */
export function micErrorMessage(error: unknown): string {
	const name = error instanceof Error || (typeof error === "object" && error !== null && "name" in error) ? String((error as { name: unknown }).name) : "";
	if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError")
		return "Microphone access is off for TeezOS. Turn it on in iOS Settings › Apps › Safari › Microphone (or allow it when asked), then try again.";
	if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found.";
	if (name === "NotReadableError" || name === "AbortError") return "The microphone is busy (a call or another app?). Try again in a moment.";
	return `Could not start recording: ${error instanceof Error ? error.message : String(error)}`;
}

/** The heard text added after what is already in the box, one space between. */
export function joinDictation(current: string, heard: string): string {
	const text = heard.trim();
	if (!text) return current;
	const before = current.replace(/\s+$/, "");
	return before ? `${before} ${text}` : text;
}

export type DictationPhase = "idle" | "starting" | "recording" | "transcribing";
export type DictationState = { readonly phase: DictationPhase; readonly error: string | null; readonly hint: string | null };
export type DictationAction =
	| { readonly type: "press" }
	| { readonly type: "started" }
	/** Let go while the microphone was still being opened (the iOS permission prompt takes the finger off). */
	| { readonly type: "released-early" }
	| { readonly type: "too-short" }
	| { readonly type: "transcribing" }
	| { readonly type: "done" }
	| { readonly type: "failed"; readonly error: string };

export const DICTATION_IDLE: DictationState = { phase: "idle", error: null, hint: null };

export function dictationReducer(state: DictationState, action: DictationAction): DictationState {
	switch (action.type) {
		case "press":
			// One recording at a time: a press while one runs or is being read changes nothing.
			return state.phase === "idle" ? { phase: "starting", error: null, hint: null } : state;
		case "started":
			return state.phase === "starting" ? { ...state, phase: "recording" } : state;
		case "released-early":
			return { phase: "idle", error: null, hint: MIC_READY };
		case "too-short":
			return { phase: "idle", error: null, hint: HOLD_HINT };
		case "transcribing":
			return { ...state, phase: "transcribing" };
		case "done":
			return DICTATION_IDLE;
		case "failed":
			return { phase: "idle", error: action.error, hint: null };
	}
}

const AUTO_SEND_KEY = "teez-dictation-autosend";

/** "Send after dictation": off unless the user turned it on. */
export function dictationAutoSend(storage: DraftStorage): boolean {
	try {
		return storage.getItem(AUTO_SEND_KEY) === "1";
	} catch {
		return false;
	}
}

export function setDictationAutoSend(storage: DraftStorage, on: boolean): void {
	try {
		if (on) storage.setItem(AUTO_SEND_KEY, "1");
		else storage.removeItem(AUTO_SEND_KEY);
	} catch {
		// Not remembered: it reads as off next time.
	}
}
