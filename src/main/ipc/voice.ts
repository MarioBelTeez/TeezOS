import { ipcMain, net, protocol, type BrowserWindow } from "electron";
import { pathToFileURL } from "node:url";
import type { SecretStore } from "../settings/secrets.ts";
import { MAX_AUDIO_BYTES, transcribeAudio, type TranscribeResult } from "../voice/transcribe.ts";
import { listElevenVoices, MAX_SPEAK_CHARS, speakEleven, type SpeakResult, type VoicesResult } from "../voice/elevenlabs.ts";
import { createSummarizer, MAX_SUMMARY_INPUT, type SummaryResult } from "../voice/summarize.ts";
import { isElevenKey, isElevenVoiceId, type VoiceStatus } from "../../shared/voice.ts";
import { KOKORO_SCHEME, type KokoroModel, type KokoroProgress } from "../voice/kokoro-model.ts";
import { KOKORO_VOICES } from "../../shared/kokoro-voices.ts";

/**
 * Voice: the mic button and Talk mode's transcription, spoken replies through
 * ElevenLabs, and the short spoken summary of a long reply. The window
 * records and plays; the keys stay here. The window only learns whether a
 * key is saved, and gets text or audio back.
 */

type KeyResult = { ok: true } | { ok: false; message: string };

export type VoiceIpcDeps = {
	readonly secrets: SecretStore;
	/** Kokoro's model on disk (downloaded on demand into the data folder). */
	readonly kokoro: KokoroModel;
	readonly getWindow: () => BrowserWindow | null;
};

/** Before the app is ready: the scheme the Kokoro worker reads its model through. */
export function registerVoiceScheme(): void {
	protocol.registerSchemesAsPrivileged([{ scheme: KOKORO_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
}

export function registerVoiceIpc({ secrets, kokoro, getWindow }: VoiceIpcDeps): void {
	const kokoroState = (): VoiceStatus["kokoro"] => kokoro.state();
	// Serves the downloaded model files and nothing else (see resolveKokoroFile);
	// a voice an older download lacks is fetched by the model first.
	protocol.handle(KOKORO_SCHEME, async (request) => {
		const file = await kokoro.file(request.url);
		if (!file) return new Response("Not found", { status: 404, headers: { "access-control-allow-origin": "*" } });
		const response = await net.fetch(pathToFileURL(file).href);
		const headers = new Headers(response.headers);
		headers.set("access-control-allow-origin", "*");
		return new Response(response.body, { status: response.status, headers });
	});
	const voiceIds = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && KOKORO_VOICES.includes(id)) : []);
	// The model and the voices the current pick needs (all of them when none are named, as before 1.1.2).
	ipcMain.handle("voice:kokoro-download", async (_event, variant: unknown, voices: unknown): Promise<KokoroProgress> =>
		kokoro.download(
			variant === "gpu" ? "gpu" : "cpu",
			(progress) => getWindow()?.webContents.send("voice:kokoro-progress", progress),
			Array.isArray(voices) ? voiceIds(voices) : KOKORO_VOICES,
		),
	);
	ipcMain.handle("voice:kokoro-remove", (): void => kokoro.remove());
	// Settings → Voice: each voice, or a language's voices, downloaded and removed on its own.
	ipcMain.handle("voice:kokoro-voices", (): string[] => kokoro.voicesOnDisk());
	ipcMain.handle("voice:kokoro-voices-download", (_event, ids: unknown): Promise<KokoroProgress> =>
		kokoro.downloadVoices(voiceIds(ids), (progress) => getWindow()?.webContents.send("voice:kokoro-voices-progress", progress)),
	);
	ipcMain.handle("voice:kokoro-voices-remove", (_event, ids: unknown): boolean => kokoro.removeVoices(voiceIds(ids)));

	const summarize = createSummarizer((url, init) => fetch(url, init), () => secrets.get("groq"));

	ipcMain.handle("voice:available", () => secrets.has("groq"));
	ipcMain.handle(
		"voice:status",
		(): VoiceStatus => ({ groq: secrets.has("groq"), elevenlabs: secrets.has("elevenlabs"), kokoro: kokoroState(), kokoroVariant: kokoro.variant() }),
	);
	ipcMain.handle("voice:transcribe", async (_event, audio: unknown, mime: unknown): Promise<TranscribeResult> => {
		if (!(audio instanceof Uint8Array) || typeof mime !== "string" || mime.length > 100) {
			return { ok: false, message: "That recording could not be read." };
		}
		if (audio.byteLength > MAX_AUDIO_BYTES) return { ok: false, message: "That recording is too long to transcribe (25 MB max)." };
		return transcribeAudio(audio, mime, secrets.get("groq"));
	});

	ipcMain.handle("voice:set-elevenlabs-key", (_event, key: unknown): KeyResult => {
		const value = typeof key === "string" ? key.trim() : "";
		if (!isElevenKey(value)) return { ok: false, message: "That does not look like an ElevenLabs API key (no spaces, 20 to 200 characters)." };
		try {
			secrets.set("elevenlabs", value);
			return { ok: true };
		} catch (error) {
			return { ok: false, message: error instanceof Error ? error.message : String(error) };
		}
	});

	ipcMain.handle("voice:eleven-speak", async (_event, text: unknown, voiceId: unknown, rate: unknown): Promise<SpeakResult> => {
		if (typeof text !== "string" || text.length > MAX_SPEAK_CHARS) return { ok: false, message: "That sentence could not be spoken." };
		const voice = isElevenVoiceId(voiceId) ? voiceId : "";
		const speed = typeof rate === "number" && Number.isFinite(rate) ? rate : 1;
		return speakEleven(text, voice, secrets.get("elevenlabs"), speed);
	});
	ipcMain.handle("voice:eleven-voices", (): Promise<VoicesResult> => listElevenVoices(secrets.get("elevenlabs")));

	ipcMain.handle("voice:summarize", async (_event, text: unknown): Promise<SummaryResult> => {
		if (typeof text !== "string" || !text.trim()) return { ok: false, message: "Nothing to summarize." };
		return summarize(text.slice(0, MAX_SUMMARY_INPUT));
	});
}
