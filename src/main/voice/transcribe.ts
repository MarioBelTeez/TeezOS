/**
 * Dictation: a recording from the chat's mic button, turned into text by
 * Whisper on Groq (the key saved for Feed). The audio is only ever in memory:
 * it goes from the window to here to Groq, and nothing is written to disk.
 */

export const TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const TRANSCRIBE_MODEL = "whisper-large-v3-turbo";
/** Groq's free tier takes files up to 25 MB; a few minutes of Opus is far below that. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
/** What MediaRecorder produces in Chromium, plus the formats Whisper reads. */
const AUDIO_TYPES = new Map<string, string>([
	["audio/webm", "webm"],
	["audio/ogg", "ogg"],
	["audio/mp4", "m4a"],
	["audio/mpeg", "mp3"],
	["audio/wav", "wav"],
]);
/** Words Whisper would otherwise mishear; a prompt only nudges spelling, it is not an instruction. */
const VOCABULARY = "TeezOS, Claude, Codex, Antigravity, Gemini, Opus, Sonnet, Haiku, Fable.";

export type TranscribeResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string };

/** "audio/webm;codecs=opus" → "webm"; null for anything that is not audio Whisper reads. */
export function audioExtension(mime: string): string | null {
	const base = mime.split(";")[0]?.trim().toLowerCase() ?? "";
	return AUDIO_TYPES.get(base) ?? null;
}

export async function transcribeAudio(
	audio: Uint8Array,
	mime: string,
	key: string | null,
	fetchImpl: typeof fetch = fetch,
): Promise<TranscribeResult> {
	if (!key) return { ok: false, message: "Dictation needs a Groq key. Add one in Settings → Feed (it's free)." };
	const extension = audioExtension(mime);
	if (!extension) return { ok: false, message: `Can't transcribe ${mime || "that recording"}.` };
	if (audio.byteLength === 0) return { ok: false, message: "Nothing was recorded." };
	if (audio.byteLength > MAX_AUDIO_BYTES) return { ok: false, message: "That recording is too long to transcribe (25 MB max)." };

	const form = new FormData();
	// A copy on a plain ArrayBuffer: Blob refuses a view that might sit on shared memory.
	form.append("file", new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] ?? mime }), `dictation.${extension}`);
	form.append("model", TRANSCRIBE_MODEL);
	form.append("response_format", "json");
	form.append("temperature", "0");
	form.append("prompt", VOCABULARY);

	let response: Response;
	try {
		response = await fetchImpl(TRANSCRIBE_URL, {
			method: "POST",
			headers: { authorization: `Bearer ${key}` },
			body: form,
			signal: AbortSignal.timeout(60_000),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, message: `Groq could not be reached: ${message}` };
	}

	if (response.status === 401) return { ok: false, message: "Groq refused the key (expired or revoked). Replace it in Settings → Feed." };
	if (response.status === 429) return { ok: false, message: "Groq's rate limit is reached; try again in a minute." };
	if (response.status === 413) return { ok: false, message: "That recording is too long for Groq." };
	if (!response.ok) return { ok: false, message: `Groq answered ${response.status}.` };

	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { ok: false, message: "Groq sent back something that isn't JSON." };
	}
	const text = body && typeof body === "object" && typeof (body as { text?: unknown }).text === "string" ? (body as { text: string }).text.trim() : null;
	if (text === null) return { ok: false, message: "Groq's answer had no text in it." };
	if (text === "") return { ok: false, message: "No speech was heard." };
	return { ok: true, text };
}
