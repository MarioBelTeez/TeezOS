/**
 * Kokoro's voices, by language, and the choice of one for a sentence. Pure:
 * shared by the settings page, the speaker, the worker and the downloader.
 *
 * English voices go through kokoro-js's own English pronunciation. Italian and
 * French ones are phonemized with eSpeak NG in that language (see
 * renderer/voice/kokoro-text.ts); Kokoro has far less training for them, so
 * they are fewer and rougher than the English ones.
 */

export type KokoroLanguage = "en-us" | "en-gb" | "it" | "fr";

export type KokoroVoiceInfo = {
	readonly id: string;
	readonly name: string;
	readonly language: KokoroLanguage;
	readonly gender: "female" | "male";
	/** hexgrad's overall grade for the voice (VOICES.md), A best, F worst. */
	readonly grade: string;
};

const voice = (id: string, grade: string): KokoroVoiceInfo => {
	const language = LANGUAGE_BY_PREFIX[id.charAt(0)];
	if (!language) throw new Error(`Unknown Kokoro language for ${id}`);
	const name = id.slice(3);
	return { id, name: `${name.charAt(0).toUpperCase()}${name.slice(1)}`, language, gender: id.charAt(1) === "f" ? "female" : "male", grade };
};

/** Kokoro's naming: the first letter is the language (a American, b British, i Italian, f French), the second the gender. */
const LANGUAGE_BY_PREFIX: Readonly<Record<string, KokoroLanguage>> = { a: "en-us", b: "en-gb", i: "it", f: "fr" };

export const KOKORO_VOICE_INFO: readonly KokoroVoiceInfo[] = [
	voice("af_heart", "A"), voice("af_alloy", "C"), voice("af_aoede", "C+"), voice("af_bella", "A-"), voice("af_jessica", "D"), voice("af_kore", "C+"),
	voice("af_nicole", "B-"), voice("af_nova", "C"), voice("af_river", "D"), voice("af_sarah", "C+"), voice("af_sky", "C-"),
	voice("am_adam", "F+"), voice("am_echo", "D"), voice("am_eric", "D"), voice("am_fenrir", "C+"), voice("am_liam", "D"), voice("am_michael", "C+"),
	voice("am_onyx", "D"), voice("am_puck", "C+"), voice("am_santa", "D-"),
	voice("bf_emma", "B-"), voice("bf_isabella", "C"), voice("bf_alice", "D"), voice("bf_lily", "D"), voice("bm_george", "C"), voice("bm_lewis", "D+"),
	voice("bm_daniel", "D"), voice("bm_fable", "C"),
	voice("if_sara", "C"), voice("im_nicola", "C"),
	voice("ff_siwis", "B-"),
];

/** Every voice file on Hugging Face (`voices/<id>.bin`) that TeezOS uses. */
export const KOKORO_VOICES: readonly string[] = KOKORO_VOICE_INFO.map((v) => v.id);

/** The settings value meaning "pick by the reply's language". */
export const KOKORO_AUTO = "auto";

export const KOKORO_LANGUAGE_LABEL: Readonly<Record<KokoroLanguage, string>> = { "en-us": "English (US)", "en-gb": "English (UK)", it: "Italiano", fr: "Français" };
const LANGUAGE_ORDER: readonly KokoroLanguage[] = ["en-us", "en-gb", "it", "fr"];

/** The language a voice speaks, or null for a name Kokoro does not have here. */
export function kokoroLanguage(id: string): KokoroLanguage | null {
	return KOKORO_VOICE_INFO.find((v) => v.id === id)?.language ?? null;
}

/**
 * The eSpeak NG voice a non-English voice is phonemized with; null for English
 * voices (kokoro-js's own path). "fr" is eSpeak's French (France): phonemizer
 * selects voices by file name, and an unknown one such as "fr-fr" silently
 * keeps the previous language.
 */
export function espeakLanguage(id: string): "it" | "fr" | null {
	const language = kokoroLanguage(id);
	return language === "it" || language === "fr" ? language : null;
}

export type KokoroVoiceOption = { readonly id: string; readonly label: string; readonly group: string };

/** The picker's entries: Auto first, then each language's voices, best grade first. */
export function kokoroVoiceOptions(): readonly KokoroVoiceOption[] {
	const auto: KokoroVoiceOption = { id: KOKORO_AUTO, label: "Auto · matches the reply's language", group: "Auto" };
	const rank = (grade: string): number => "ABCDF".indexOf(grade.charAt(0)) * 3 + (grade.endsWith("+") ? 0 : grade.endsWith("-") ? 2 : 1);
	return [
		auto,
		...LANGUAGE_ORDER.flatMap((language) =>
			KOKORO_VOICE_INFO.filter((v) => v.language === language)
				.toSorted((a, b) => rank(a.grade) - rank(b.grade))
				.map((v) => ({ id: v.id, label: `${v.name} · ${v.gender} · grade ${v.grade}`, group: KOKORO_LANGUAGE_LABEL[language] })),
		),
	];
}

export type ReplyLanguage = "en" | "it" | "fr";

/** The voice Auto uses for each language: the best-graded one. */
export const KOKORO_AUTO_VOICE: Readonly<Record<ReplyLanguage, string>> = { en: "af_heart", it: "if_sara", fr: "ff_siwis" };

/**
 * Short, frequent words found in only one of the three languages. Words they
 * share ("la", "a", "tu", "non", "qui", "si", "le", "on") are left out.
 */
const MARKERS: Readonly<Record<ReplyLanguage, ReadonlySet<string>>> = {
	en: new Set("the and is are was were you your this that with have has what which would there their they it's i'm don't can't of to for not be will".split(" ")),
	it: new Set("il lo gli della delle degli che per una sono è c'è sei siamo questo questa quello anche come perché più ciao grazie molto ancora già cosa sì ho hai ha abbiamo nel nella con mi ti ci vi".split(" ")),
	fr: new Set("les des du est sont et je nous vous ils elles une pas que pour avec dans sur c'est ce cette mais très oui bonjour merci aussi j'ai n'est au aux être avoir".split(" ")),
};
/** Letters only one of them uses much: ì and ò are Italian; â ê î ô û ç ë ï œ, "j'" and "qu'" are French. */
const ACCENTS: Readonly<Record<ReplyLanguage, RegExp>> = { en: /(?!)/g, it: /[ìò]/g, fr: /[âêîôûçëïœ]|\b(?:j|qu)'/g };

/**
 * The language of a sentence, from its common words and accents; null when
 * it is too short or too mixed to tell (then the previous sentence's holds).
 */
export function detectLanguage(text: string): ReplyLanguage | null {
	const lower = text.toLowerCase().replace(/[’`]/g, "'");
	const words = lower.match(/[\p{L}']+/gu) ?? [];
	const score: Record<ReplyLanguage, number> = { en: 0, it: 0, fr: 0 };
	for (const word of words) for (const language of ["en", "it", "fr"] as const) if (MARKERS[language].has(word)) score[language] += 1;
	for (const language of ["it", "fr"] as const) score[language] += 0.5 * (lower.match(ACCENTS[language])?.length ?? 0);
	const ranked = (Object.entries(score) as [ReplyLanguage, number][]).toSorted((a, b) => b[1] - a[1]);
	const [best, second] = ranked;
	if (!best || best[1] < 1 || (second && best[1] - second[1] < 1)) return null;
	return best[0];
}

/** The concrete voice for a sentence: the one picked, or for Auto the voice of the sentence's language (else the last one's, else English). */
export function resolveKokoroVoice(setting: string, text: string, previous: ReplyLanguage | null): { readonly voice: string; readonly language: ReplyLanguage | null } {
	if (setting !== KOKORO_AUTO) return { voice: setting, language: previous };
	const language = detectLanguage(text) ?? previous;
	return { voice: KOKORO_AUTO_VOICE[language ?? "en"], language };
}

/**
 * The voices a setting needs on disk: the one picked, or Auto's three (one
 * per language). The first download fetches only these with the shared
 * model; every other voice is a small file of its own, fetched when asked for.
 */
export function kokoroVoicesFor(setting: string): readonly string[] {
	if (setting !== KOKORO_AUTO && KOKORO_VOICES.includes(setting)) return [setting];
	return [...new Set(Object.values(KOKORO_AUTO_VOICE))];
}

/** A language's voices as one pack (English counts its US and UK voices together). */
export type KokoroPackId = "en" | "it" | "fr";
export const KOKORO_PACK_LABEL: Readonly<Record<KokoroPackId, string>> = { en: "English", it: "Italiano", fr: "Français" };
const PACK_ORDER: readonly KokoroPackId[] = ["en", "it", "fr"];

export const kokoroPackOf = (language: KokoroLanguage): KokoroPackId => (language === "it" ? "it" : language === "fr" ? "fr" : "en");

export type KokoroPackVoice = KokoroVoiceInfo & { readonly downloaded: boolean; readonly inUse: boolean };
export type KokoroPack = {
	readonly id: KokoroPackId;
	readonly label: string;
	readonly voices: readonly KokoroPackVoice[];
	readonly downloaded: number;
	/** Ids still missing, for "Download all". */
	readonly missing: readonly string[];
	/** Ids on disk that the current setting does not need, for "Remove all". */
	readonly removable: readonly string[];
};

/**
 * Settings → Voice's list of voice packs: per language, which voices are on
 * this PC, which are in use by the current pick (those cannot be removed
 * while picked) and what "Download all" / "Remove all" would touch.
 */
export function kokoroPacks(onDisk: ReadonlySet<string>, setting: string): readonly KokoroPack[] {
	const inUse = new Set(kokoroVoicesFor(setting));
	return PACK_ORDER.map((id) => {
		const voices = KOKORO_VOICE_INFO.filter((v) => kokoroPackOf(v.language) === id).map((v): KokoroPackVoice => ({ ...v, downloaded: onDisk.has(v.id), inUse: inUse.has(v.id) }));
		return {
			id,
			label: KOKORO_PACK_LABEL[id],
			voices,
			downloaded: voices.filter((v) => v.downloaded).length,
			missing: voices.filter((v) => !v.downloaded).map((v) => v.id),
			removable: voices.filter((v) => v.downloaded && !v.inUse).map((v) => v.id),
		};
	});
}
