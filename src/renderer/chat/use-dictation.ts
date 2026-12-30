import { useCallback, useEffect, useRef, useState } from "react";
import { stopSpeaking } from "../voice/controller.ts";
import { onVoiceButton } from "../voice/kokoro-intro.ts";
import { isMac, isWindows } from "../platform.ts";

/**
 * The mic button: record with MediaRecorder, hand the clip to the main
 * process (Groq Whisper), give the text back. Click to start, click again to
 * stop and transcribe; cancel throws the clip away.
 */

export type DictationState =
	| { readonly kind: "idle" }
	| { readonly kind: "recording"; readonly startedAt: number }
	| { readonly kind: "transcribing" }
	| { readonly kind: "error"; readonly message: string };

/** Long enough for a real thought; a forgotten mic stops itself. */
const MAX_RECORDING_MS = 5 * 60 * 1000;

function pickMime(): string {
	for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
		if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) return type;
	}
	return "";
}

export function useDictation(onText: (text: string) => void): {
	readonly state: DictationState;
	readonly toggle: () => void;
	readonly cancel: () => void;
} {
	const [state, setState] = useState<DictationState>({ kind: "idle" });
	const recorder = useRef<MediaRecorder | null>(null);
	const chunks = useRef<Blob[]>([]);
	const discard = useRef(false);
	const limit = useRef<ReturnType<typeof setTimeout> | null>(null);
	const textHandler = useRef(onText);
	textHandler.current = onText;

	const release = (): void => {
		if (limit.current) clearTimeout(limit.current);
		limit.current = null;
		recorder.current?.stream.getTracks().forEach((track) => track.stop());
		recorder.current = null;
	};

	const start = async (): Promise<void> => {
		// You are about to talk: TeezOS stops talking.
		stopSpeaking();
		// The first voice button ever pressed says TeezOS speaks with Kokoro now.
		onVoiceButton();
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
		} catch (error) {
			const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
			setState({
				kind: "error",
				message: denied ? `The microphone is blocked. Allow it in ${isWindows ? "Windows Settings → Privacy → Microphone" : isMac ? "System Settings → Privacy & Security → Microphone" : "your system's privacy settings"}.` : "No microphone was found.",
			});
			return;
		}
		const mime = pickMime();
		const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
		chunks.current = [];
		discard.current = false;
		rec.ondataavailable = (event) => {
			if (event.data.size > 0) chunks.current.push(event.data);
		};
		rec.onstop = () => {
			const type = rec.mimeType || mime || "audio/webm";
			release();
			if (discard.current) {
				setState({ kind: "idle" });
				return;
			}
			setState({ kind: "transcribing" });
			void new Blob(chunks.current, { type })
				.arrayBuffer()
				.then((buffer) => window.teez.voice.transcribe(new Uint8Array(buffer), type))
				.then(
					(result) => {
						if (result.ok) {
							textHandler.current(result.text);
							setState({ kind: "idle" });
						} else {
							setState({ kind: "error", message: result.message });
						}
					},
					(error: unknown) => setState({ kind: "error", message: String(error) }),
				);
		};
		recorder.current = rec;
		rec.start();
		limit.current = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_RECORDING_MS);
		setState({ kind: "recording", startedAt: Date.now() });
	};

	const toggle = useCallback((): void => {
		const rec = recorder.current;
		if (rec && rec.state === "recording") {
			rec.stop();
			return;
		}
		if (state.kind === "transcribing") return;
		void start();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [state.kind]);

	const cancel = useCallback((): void => {
		const rec = recorder.current;
		if (rec && rec.state === "recording") {
			discard.current = true;
			rec.stop();
		} else if (state.kind === "error") {
			setState({ kind: "idle" });
		}
	}, [state.kind]);

	// Leaving the chat stops the mic and drops the clip.
	useEffect(
		() => () => {
			discard.current = true;
			if (recorder.current?.state === "recording") recorder.current.stop();
			release();
		},
		[],
	);

	return { state, toggle, cancel };
}
