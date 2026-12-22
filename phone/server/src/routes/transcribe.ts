import { audioExtension, transcribeAudio } from "../../../../src/main/voice/transcribe.ts";
import { HttpError, readJsonBody, type Route } from "../http.ts";

/**
 * Dictation from the phone: `POST /api/transcribe` with `{ audio, mime }`
 * (the recording as base64, since every write here is JSON), answered with
 * `{ text }`. Whisper on Groq does the work, with the Groq key the PC pushed
 * for Feed (`keys.json`). The same Tailscale identity and same-site checks as
 * every other route apply (http.ts). The audio is only ever in memory: from
 * the phone, to here, to Groq; nothing is written to disk or logged.
 *
 * The checks and the Groq call are the desktop's own (`transcribeAudio`, no
 * Electron in it), so the phone and the PC accept the same recordings.
 */

const PATH = "/api/transcribe";
/** Far above five minutes of AAC or Opus (about 2-5 MB), far below Groq's 25 MB. */
export const MAX_DICTATION_BYTES = 10 * 1024 * 1024;
/** base64 is 4/3 of the audio, plus the JSON around it. */
const MAX_BODY_BYTES = Math.ceil((MAX_DICTATION_BYTES * 4) / 3) + 4096;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const NO_GROQ_KEY =
	"Dictation needs a Groq key on the phone server. On the PC: Settings → Feed, add a Groq key (it's free), then press Send keys to the phone server.";

export type TranscribeRouteDeps = {
	/** The Groq key from keys.json, read on each request; null when none is saved. */
	readonly groqKey: () => string | null;
	readonly fetch?: typeof fetch;
};

const record = (body: unknown): Record<string, unknown> => (typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {});

/** The desktop's messages send the user to Settings → Feed; from the phone, that is on the PC, and the key must be sent again. */
const forPhone = (message: string): string => message.replace("Settings → Feed", "Settings → Feed on the PC (then Send keys to the phone server)");

export function createTranscribeRoute(deps: TranscribeRouteDeps): Route {
	return async (req, url) => {
		if (url.pathname !== PATH) return null;
		if (req.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
		const body = record(await readJsonBody(req, MAX_BODY_BYTES));
		const mime = typeof body["mime"] === "string" && body["mime"].length <= 100 ? body["mime"] : "";
		const audio = typeof body["audio"] === "string" ? body["audio"] : "";
		if (!audioExtension(mime)) throw new HttpError(415, `Can't transcribe ${mime || "that recording"}: send audio/mp4, webm, ogg, mpeg or wav.`);
		if (audio === "" || !BASE64.test(audio)) throw new HttpError(400, "audio must be the recording as base64");
		const bytes = Buffer.from(audio, "base64");
		if (bytes.byteLength === 0) throw new HttpError(400, "Nothing was recorded.");
		if (bytes.byteLength > MAX_DICTATION_BYTES) throw new HttpError(413, "That recording is too long (10 MB at most, about 10 minutes).");

		const key = deps.groqKey();
		if (!key) return { status: 503, body: { error: NO_GROQ_KEY } };
		const result = await transcribeAudio(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), mime, key, deps.fetch ?? fetch);
		if (result.ok) return { status: 200, body: { text: result.text } };
		return { status: 502, body: { error: forPhone(result.message) } };
	};
}
