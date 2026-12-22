import { useCallback, useEffect, useReducer, useRef } from "react";
import { postJson } from "../api.ts";
import {
	DICTATION_IDLE,
	dictationReducer,
	MAX_RECORD_MS,
	MAX_RECORDING_BYTES,
	MIN_RECORD_MS,
	micErrorMessage,
	NO_RECORDER,
	pickRecordingType,
} from "../voice.ts";

/**
 * Hold-to-talk: `press` opens the microphone and records, `release` stops and
 * sends the recording to the server for text, which goes to `onText`. The
 * microphone is closed the moment recording stops (the orange dot goes away)
 * and on unmount; nothing is kept once the text is back.
 */

/** The recording as base64, for the JSON body. */
function base64Of(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const url = String(reader.result);
			resolve(url.slice(url.indexOf(",") + 1));
		};
		reader.onerror = () => reject(reader.error ?? new Error("Could not read the recording."));
		reader.readAsDataURL(blob);
	});
}

type Recording = { stream: MediaStream; recorder: MediaRecorder | null; chunks: Blob[]; startedAt: number; released: boolean; timer: ReturnType<typeof setTimeout> | null };

export function useDictation(onText: (text: string) => void) {
	const [state, dispatch] = useReducer(dictationReducer, DICTATION_IDLE);
	const current = useRef<Recording | null>(null);
	/** True from press until the microphone is open: a release then cannot stop a recorder that does not exist yet. */
	const opening = useRef(false);
	const releasedWhileOpening = useRef(false);
	const latest = useRef(onText);
	latest.current = onText;

	const closeMic = (recording: Recording): void => {
		if (recording.timer) clearTimeout(recording.timer);
		for (const track of recording.stream.getTracks()) track.stop();
	};

	const transcribe = async (blob: Blob): Promise<void> => {
		if (blob.size > MAX_RECORDING_BYTES) return dispatch({ type: "failed", error: "That recording is too long (10 MB at most)." });
		dispatch({ type: "transcribing" });
		let audio: string;
		try {
			audio = await base64Of(blob);
		} catch (error) {
			return dispatch({ type: "failed", error: error instanceof Error ? error.message : String(error) });
		}
		const result = await postJson<{ text: string }>("/api/transcribe", { audio, mime: blob.type || "audio/mp4" });
		if (!result.ok) return dispatch({ type: "failed", error: result.error });
		dispatch({ type: "done" });
		latest.current(result.data.text);
	};

	const release = useCallback((): void => {
		if (opening.current) {
			releasedWhileOpening.current = true;
			return;
		}
		const recording = current.current;
		if (!recording || recording.released) return;
		recording.released = true;
		if (recording.recorder && recording.recorder.state !== "inactive") recording.recorder.stop();
		else closeMic(recording);
	}, []);

	const press = useCallback(async (): Promise<void> => {
		if (current.current || opening.current) return;
		dispatch({ type: "press" });
		const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
		if (!devices?.getUserMedia || typeof MediaRecorder === "undefined") return dispatch({ type: "failed", error: NO_RECORDER });
		const type = pickRecordingType(typeof MediaRecorder.isTypeSupported === "function" ? (t) => MediaRecorder.isTypeSupported(t) : undefined);
		if (type === null) return dispatch({ type: "failed", error: NO_RECORDER });

		opening.current = true;
		releasedWhileOpening.current = false;
		let stream: MediaStream;
		try {
			stream = await devices.getUserMedia({ audio: true });
		} catch (error) {
			opening.current = false;
			return dispatch({ type: "failed", error: micErrorMessage(error) });
		}
		opening.current = false;
		const recording: Recording = { stream, recorder: null, chunks: [], startedAt: Date.now(), released: false, timer: null };
		if (releasedWhileOpening.current) {
			// The finger came off while iOS asked for the microphone: nothing to record yet.
			closeMic(recording);
			return dispatch({ type: "released-early" });
		}

		let recorder: MediaRecorder;
		try {
			recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
		} catch (error) {
			closeMic(recording);
			return dispatch({ type: "failed", error: micErrorMessage(error) });
		}
		recording.recorder = recorder;
		current.current = recording;
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) recording.chunks.push(event.data);
		};
		recorder.onstop = () => {
			closeMic(recording);
			current.current = null;
			if (Date.now() - recording.startedAt < MIN_RECORD_MS || recording.chunks.length === 0) return dispatch({ type: "too-short" });
			void transcribe(new Blob(recording.chunks, { type: recorder.mimeType || type || "audio/mp4" }));
		};
		recorder.onerror = () => {
			closeMic(recording);
			current.current = null;
			dispatch({ type: "failed", error: "Recording stopped unexpectedly." });
		};
		recorder.start();
		recording.startedAt = Date.now();
		recording.timer = setTimeout(release, MAX_RECORD_MS);
		dispatch({ type: "started" });
	}, [release]);

	// Leaving the screen mid-recording closes the microphone and drops the recording.
	useEffect(
		() => () => {
			const recording = current.current;
			if (!recording) return;
			current.current = null;
			if (recording.recorder) recording.recorder.onstop = null;
			if (recording.recorder && recording.recorder.state !== "inactive") recording.recorder.stop();
			closeMic(recording);
		},
		[],
	);

	return { state, press, release };
}
