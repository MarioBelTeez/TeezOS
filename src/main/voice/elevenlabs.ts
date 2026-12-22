import { DEFAULT_ELEVEN_VOICE, ELEVEN_MODEL, isElevenVoiceId } from "../../shared/voice.ts";

/**
 * Spoken replies through ElevenLabs. The key never leaves the main process:
 * the window sends a sentence, gets MP3 bytes back. Flash v2.5 is their
 * low-latency model; one sentence per request keeps the first word quick.
 */

export const ELEVEN_HOST = "api.elevenlabs.io";
/** A sentence, generously; a whole reply never goes in one request. */
export const MAX_SPEAK_CHARS = 2000;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const SPEAK_TIMEOUT_MS = 30_000;

export type SpeakResult = { readonly ok: true; readonly audio: Uint8Array; readonly mime: string } | { readonly ok: false; readonly message: string };
export type ElevenVoice = { readonly id: string; readonly name: string };
export type VoicesResult = { readonly ok: true; readonly voices: readonly ElevenVoice[] } | { readonly ok: false; readonly message: string };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function buildSpeakRequest(text: string, voiceId: string, key: string, rate = 1): { readonly url: string; readonly init: RequestInit } {
	const voice = isElevenVoiceId(voiceId) ? voiceId : DEFAULT_ELEVEN_VOICE;
	const speed = Math.min(1.2, Math.max(0.7, rate));
	return {
		url: `https://${ELEVEN_HOST}/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_128`,
		init: {
			method: "POST",
			headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
			body: JSON.stringify({
				text,
				model_id: ELEVEN_MODEL,
				voice_settings: { stability: 0.5, similarity_boost: 0.75, speed },
			}),
			redirect: "error",
		},
	};
}

function refusal(status: number): string {
	if (status === 401) return "ElevenLabs refused the key (wrong, expired or revoked). Replace it in Settings → Chat → Voice.";
	if (status === 402) return "ElevenLabs says the account is out of credits.";
	if (status === 404) return "ElevenLabs does not know that voice id. Pick another in Settings → Chat → Voice.";
	if (status === 422) return "ElevenLabs could not read that request.";
	if (status === 429) return "ElevenLabs is busy or the rate limit is reached; try again in a moment.";
	return `ElevenLabs answered ${status}.`;
}

async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
	if (!response.body) return new Uint8Array();
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => undefined);
			return null;
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

const hide = (text: string, key: string): string => (key.length >= 8 ? text.split(key).join("[key hidden]") : text);

export async function speakEleven(text: string, voiceId: string, key: string | null, rate: number, fetchImpl: Fetch = fetch): Promise<SpeakResult> {
	if (!key) return { ok: false, message: "ElevenLabs needs a key. Add one in Settings → Chat → Voice." };
	const said = text.trim();
	if (!said) return { ok: false, message: "Nothing to say." };
	if (said.length > MAX_SPEAK_CHARS) return { ok: false, message: "That sentence is too long to speak." };
	const { url, init } = buildSpeakRequest(said, voiceId, key, rate);
	let response: Response;
	try {
		response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(SPEAK_TIMEOUT_MS) });
	} catch (error) {
		return { ok: false, message: `ElevenLabs could not be reached: ${hide(error instanceof Error ? error.message : String(error), key)}` };
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		return { ok: false, message: refusal(response.status) };
	}
	const audio = await readCapped(response, MAX_AUDIO_BYTES).catch(() => null);
	if (!audio) return { ok: false, message: "ElevenLabs' audio could not be read." };
	if (audio.byteLength === 0) return { ok: false, message: "ElevenLabs sent no audio." };
	return { ok: true, audio, mime: "audio/mpeg" };
}

/** The account's voices (premade, cloned and library), for the picker in Settings. */
export async function listElevenVoices(key: string | null, fetchImpl: Fetch = fetch): Promise<VoicesResult> {
	if (!key) return { ok: false, message: "Add an ElevenLabs key first." };
	let response: Response;
	try {
		response = await fetchImpl(`https://${ELEVEN_HOST}/v1/voices`, {
			method: "GET",
			headers: { "xi-api-key": key },
			redirect: "error",
			signal: AbortSignal.timeout(15_000),
		});
	} catch (error) {
		return { ok: false, message: `ElevenLabs could not be reached: ${hide(error instanceof Error ? error.message : String(error), key)}` };
	}
	if (!response.ok) return { ok: false, message: refusal(response.status) };
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { ok: false, message: "ElevenLabs' voice list was not readable." };
	}
	const list = body && typeof body === "object" && Array.isArray((body as { voices?: unknown }).voices) ? (body as { voices: unknown[] }).voices : [];
	const voices: ElevenVoice[] = [];
	for (const entry of list) {
		if (!entry || typeof entry !== "object") continue;
		const id = (entry as { voice_id?: unknown }).voice_id;
		const name = (entry as { name?: unknown }).name;
		if (isElevenVoiceId(id) && typeof name === "string") voices.push({ id, name: name.slice(0, 80) });
		if (voices.length >= 200) break;
	}
	return { ok: true, voices };
}
