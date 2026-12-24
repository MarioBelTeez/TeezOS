import { bool, clampFloat, isBag, pick, str } from "./normalize.ts";
import { KOKORO_AUTO, kokoroVoicesFor } from "./kokoro-voices.ts";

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
	/**
	 * True once the engine (or a system voice) was picked in Settings. Before
	 * 1.1.2 the system voice was the default and nothing said whether it had
	 * been chosen; an engine nobody picked follows the default (Kokoro).
	 */
	readonly engineChosen: boolean;
	/** The one-time "TeezOS now speaks with Kokoro" notice was dismissed. */
	readonly kokoroIntroSeen: boolean;
};

/** "George": a premade ElevenLabs voice every account has, good in English, Italian and French with Flash v2.5. */
export const DEFAULT_ELEVEN_VOICE = "JBFqnCBsd6RMkjVDRZzb";
export const ELEVEN_MODEL = "eleven_flash_v2_5";
/** Auto: the voice follows the reply's language (English, Italian or French). */
export const DEFAULT_KOKORO_VOICE = KOKORO_AUTO;
/** Kokoro's two builds: full precision on the graphics card (WebGPU), or quantized on the CPU (WebAssembly). */
export type KokoroVariant = "gpu" | "cpu";

/** Kokoro's model file for each build, in bytes (Hugging Face's sizes). */
export const KOKORO_MODEL_BYTES: Readonly<Record<KokoroVariant, number>> = { gpu: 325_500_000, cpu: 92_400_000 };
/** A voice is a 510 × 256 float32 table: every one is this size. */
export const KOKORO_VOICE_BYTES = 522_240;
/** The tokenizer and config files, roughly. */
const KOKORO_EXTRA_BYTES = 3_000_000;

/**
 * What a download of one build brings: the shared model and tokenizer, plus
 * `voices` voice files (each a small file of its own). The first use
 * fetches only the voices the current pick needs: Auto's three by default.
 */
export function kokoroDownloadBytes(variant: KokoroVariant, voices = kokoroVoicesFor(KOKORO_AUTO).length): number {
	return KOKORO_MODEL_BYTES[variant] + voices * KOKORO_VOICE_BYTES + KOKORO_EXTRA_BYTES;
}

/** The model alone, shared by every voice. */
export function kokoroModelBytes(variant: KokoroVariant): number {
	return KOKORO_MODEL_BYTES[variant] + KOKORO_EXTRA_BYTES;
}

/** "345 MB". */
export function formatMegabytes(bytes: number): string {
	return `${Math.round(bytes / 1_000_000)} MB`;
}

/** Kokoro's voices (English, Italian, French) live in kokoro-voices.ts. */
export { KOKORO_AUTO, KOKORO_VOICES } from "./kokoro-voices.ts";

/** Kokoro since 1.1.2: free, natural and on this PC (the system voices sounded robotic). */
export const DEFAULT_ENGINE: TtsEngineId = "kokoro";

export const DEFAULT_VOICE: VoiceSettings = {
	speakReplies: false,
	engine: DEFAULT_ENGINE,
	systemVoice: "",
	elevenVoiceId: DEFAULT_ELEVEN_VOICE,
	kokoroVoice: DEFAULT_KOKORO_VOICE,
	rate: 1,
	summarizeLong: true,
	engineChosen: false,
	kokoroIntroSeen: false,
};

/** An ElevenLabs voice id: letters and digits only, so it cannot change the URL it goes into. */
export function isElevenVoiceId(value: unknown): value is string {
	return typeof value === "string" && /^[A-Za-z0-9]{8,40}$/.test(value);
}

/** Kokoro voice names look like `af_heart`, `bm_george`, `if_sara`; `auto` picks one by the reply's language. */
export function isKokoroVoice(value: unknown): value is string {
	return typeof value === "string" && (value === KOKORO_AUTO || /^[a-z]{2}_[a-z]{2,20}$/.test(value));
}

export const MAX_ELEVEN_KEY = 200;

/** An ElevenLabs API key (`sk_…` today, bare hex on older accounts): printable, no spaces. */
export function isElevenKey(value: unknown): value is string {
	return typeof value === "string" && value.length >= 20 && value.length <= MAX_ELEVEN_KEY && /^[\x21-\x7e]+$/.test(value);
}

/**
 * The engine to use from what was saved. Before 1.1.2 every install saved
 * "system" whether or not anyone picked it, so "system" only counts as a
 * choice when Settings marked it as one (`engineChosen`) or a particular
 * Windows voice was picked; otherwise the default (Kokoro) takes over.
 * ElevenLabs and Kokoro were always picked by hand, so they stay.
 */
export function savedEngine(engine: unknown, engineChosen: boolean, systemVoice: string): TtsEngineId {
	const saved = pick(engine, TTS_ENGINE_IDS, DEFAULT_ENGINE);
	if (saved === "system" && !engineChosen && systemVoice === "") return DEFAULT_ENGINE;
	return saved;
}

export function normalizeVoice(raw: unknown): VoiceSettings {
	const v = isBag(raw) ? raw : {};
	const rawSystemVoice = str(v["systemVoice"]) ?? "";
	const systemVoice = rawSystemVoice.length <= 200 ? rawSystemVoice : "";
	const engineChosen = bool(v["engineChosen"], DEFAULT_VOICE.engineChosen);
	return {
		speakReplies: bool(v["speakReplies"], DEFAULT_VOICE.speakReplies),
		engine: savedEngine(v["engine"], engineChosen, systemVoice),
		systemVoice,
		elevenVoiceId: isElevenVoiceId(v["elevenVoiceId"]) ? v["elevenVoiceId"] : DEFAULT_VOICE.elevenVoiceId,
		kokoroVoice: isKokoroVoice(v["kokoroVoice"]) ? v["kokoroVoice"] : DEFAULT_VOICE.kokoroVoice,
		rate: clampFloat(v["rate"], 0.7, 1.5, DEFAULT_VOICE.rate),
		summarizeLong: bool(v["summarizeLong"], DEFAULT_VOICE.summarizeLong),
		engineChosen,
		kokoroIntroSeen: bool(v["kokoroIntroSeen"], DEFAULT_VOICE.kokoroIntroSeen),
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
 * here: a voice button (see `voiceEntryPlan`) or the Settings page does that.
 */
export function chooseEngine(wanted: TtsEngineId, status: VoiceStatus): EngineChoice {
	if (wanted === "elevenlabs" && !status.elevenlabs) {
		return { engine: "system", notice: "ElevenLabs needs a key (Settings → Chat → Voice); using the system voice." };
	}
	if (wanted === "kokoro" && status.kokoro !== "ready") {
		return {
			engine: "system",
			notice: status.kokoro === "downloading" ? "The Kokoro voice is still downloading; using the system voice until it is ready." : "The Kokoro voice is not downloaded yet (Settings → Chat → Voice); using the system voice.",
		};
	}
	return { engine: wanted, notice: null };
}

export type VoiceEntryPlan = {
	/** Show the one-time "TeezOS now speaks with Kokoro" notice. */
	readonly showIntro: boolean;
	/** Start Kokoro's download (and show its progress). */
	readonly download: boolean;
};

/**
 * What a click on a voice button (speak replies, Talk, the mic) does before its
 * own job: the first one shows the Kokoro notice once, and while Kokoro is the
 * engine and its model is not on this PC yet, the download starts, so the
 * voice is never silently stuck on the system one. Someone who picked
 * ElevenLabs or the system voice by hand is left alone: the notice would
 * announce a voice they will not hear.
 */
export function voiceEntryPlan(voice: Pick<VoiceSettings, "engine" | "kokoroIntroSeen">, kokoro: VoiceStatus["kokoro"] | null): VoiceEntryPlan {
	if (voice.engine !== "kokoro") return { showIntro: false, download: false };
	return { showIntro: !voice.kokoroIntroSeen, download: kokoro === "missing" };
}
