import { bool, clampFloat, isBag, pick, str } from "./normalize.ts";

/**
 * Voice settings (Settings → Chat → Voice) and the checks shared by the
 * window and the main process. Engines speak the assistant's replies; the
 * keys for the paid ones stay in the main process.
 */

export type TtsEngineId = "system" | "elevenlabs" | "kokoro";
export const TTS_ENGINE_IDS: readonly TtsEngineId[] = ["system", "elevenlabs", "kokoro"];

export type VoiceSettings = {
	/** New chats start with "speak replies" on. Each chat has its own toggle in the composer bar. */
	readonly speakReplies: boolean;
	readonly engine: TtsEngineId;
	/** A Web Speech voice's name; "" is the system default. */
	readonly systemVoice: string;
	readonly elevenVoiceId: string;
	readonly kokoroVoice: string;
	/** 0.7–1.5; applied by the engines that support it. */
	readonly rate: number;
	/** Talk mode: a long reply is spoken as a short summary (Groq) and stays in full on screen. */
	readonly summarizeLong: boolean;
};

/** "George": a premade ElevenLabs voice every account has, good in English, Italian and French with Flash v2.5. */
export const DEFAULT_ELEVEN_VOICE = "JBFqnCBsd6RMkjVDRZzb";
export const ELEVEN_MODEL = "eleven_flash_v2_5";
export const DEFAULT_KOKORO_VOICE = "af_heart";
/** Kokoro's two builds: full precision on the graphics card (WebGPU), or quantized on the CPU (WebAssembly). */
export type KokoroVariant = "gpu" | "cpu";

/** kokoro-js reads English voices only (its phonemizer speaks en-us and en-gb). */
export const KOKORO_VOICES = [
	"af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
	"am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
	"bf_emma", "bf_isabella", "bf_alice", "bf_lily", "bm_george", "bm_lewis", "bm_daniel", "bm_fable",
] as const;

export const DEFAULT_VOICE: VoiceSettings = {
	speakReplies: false,
	engine: "system",
	systemVoice: "",
	elevenVoiceId: DEFAULT_ELEVEN_VOICE,
	kokoroVoice: DEFAULT_KOKORO_VOICE,
	rate: 1,
	summarizeLong: true,
};

/** An ElevenLabs voice id: letters and digits only, so it cannot change the URL it goes into. */
export function isElevenVoiceId(value: unknown): value is string {
	return typeof value === "string" && /^[A-Za-z0-9]{8,40}$/.test(value);
}

/** Kokoro voice names look like `af_heart`, `bm_george`, `if_sara`. */
export function isKokoroVoice(value: unknown): value is string {
	return typeof value === "string" && /^[a-z]{2}_[a-z]{2,20}$/.test(value);
}

export const MAX_ELEVEN_KEY = 200;

/** An ElevenLabs API key (`sk_…` today, bare hex on older accounts): printable, no spaces. */
export function isElevenKey(value: unknown): value is string {
	return typeof value === "string" && value.length >= 20 && value.length <= MAX_ELEVEN_KEY && /^[\x21-\x7e]+$/.test(value);
}

export function normalizeVoice(raw: unknown): VoiceSettings {
	const v = isBag(raw) ? raw : {};
	const systemVoice = str(v["systemVoice"]) ?? "";
	return {
		speakReplies: bool(v["speakReplies"], DEFAULT_VOICE.speakReplies),
		engine: pick(v["engine"], TTS_ENGINE_IDS, DEFAULT_VOICE.engine),
		systemVoice: systemVoice.length <= 200 ? systemVoice : "",
		elevenVoiceId: isElevenVoiceId(v["elevenVoiceId"]) ? v["elevenVoiceId"] : DEFAULT_VOICE.elevenVoiceId,
		kokoroVoice: isKokoroVoice(v["kokoroVoice"]) ? v["kokoroVoice"] : DEFAULT_VOICE.kokoroVoice,
		rate: clampFloat(v["rate"], 0.7, 1.5, DEFAULT_VOICE.rate),
		summarizeLong: bool(v["summarizeLong"], DEFAULT_VOICE.summarizeLong),
	};
}

/** What the main process says it can do, for picking the engine that will actually speak. */
export type VoiceStatus = {
	readonly groq: boolean;
	readonly elevenlabs: boolean;
	readonly kokoro: "missing" | "downloading" | "ready";
	/** Which Kokoro build is on disk, when one is. */
	readonly kokoroVariant: KokoroVariant | null;
};

export type EngineChoice = { readonly engine: TtsEngineId; readonly notice: string | null };

/**
 * The engine that speaks: the one picked in Settings when it can work, else
 * the system voice with a line saying why. Kokoro is never downloaded from
 * here; the Settings page does that when you pick it.
 */
export function chooseEngine(wanted: TtsEngineId, status: VoiceStatus): EngineChoice {
	if (wanted === "elevenlabs" && !status.elevenlabs) {
		return { engine: "system", notice: "ElevenLabs needs a key (Settings → Chat → Voice); using the system voice." };
	}
	if (wanted === "kokoro" && status.kokoro !== "ready") {
		return {
			engine: "system",
			notice: status.kokoro === "downloading" ? "The Kokoro voice is still downloading; using the system voice." : "The Kokoro voice is not downloaded yet (Settings → Chat → Voice); using the system voice.",
		};
	}
	return { engine: wanted, notice: null };
}
