import { espeakLanguage } from "../../shared/kokoro-voices.ts";

/**
 * How a sentence becomes Kokoro's input for an Italian or French voice. Pure
 * (eSpeak is passed in), so it is tested without the worker.
 *
 * kokoro-js only knows English: its `generate()` runs English text rules and
 * English pronunciation. For the other voices this does what Kokoro's own
 * Python pipeline does (misaki's EspeakG2P): eSpeak NG in the voice's
 * language, punctuation kept as it is, eSpeak's affricates and diphthongs
 * written as Kokoro's single symbols. Its output is tokenized and given to
 * `generate_from_ids`.
 */

/** Which pronunciation a voice uses: kokoro-js's English one, or eSpeak NG in its language. */
export type KokoroPath = { readonly kind: "english" } | { readonly kind: "espeak"; readonly language: "it" | "fr" };

export function kokoroPath(voice: string): KokoroPath {
	const language = espeakLanguage(voice);
	return language ? { kind: "espeak", language } : { kind: "english" };
}

/** The punctuation Kokoro reads as pauses and intonation (kokoro-js's own set). */
const PUNCTUATION = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g;

/**
 * The language-neutral part of kokoro-js's text clean-up: quotes and spaces.
 * Numbers, abbreviations and units are left to eSpeak, which reads them in
 * the voice's language ("3,5" as "tre virgola cinque"); the English rules
 * ("$5" as "five dollars", "Dr." as "Doctor") would be wrong here.
 */
export function normalizeForEspeak(text: string): string {
	return text
		.replace(/[‘’]/g, "'")
		.replace(/«\s*/g, "“")
		.replace(/\s*»/g, "”")
		.replace(/[^\S\n]+/g, " ")
		.trim();
}

/** The text split into words for eSpeak and punctuation kept as is. A "3,5", "1.000" or "15:30" stays one piece, for eSpeak to read as a number. */
export function splitPunctuation(text: string): readonly { readonly punctuation: boolean; readonly text: string }[] {
	const parts: { punctuation: boolean; text: string }[] = [];
	const push = (punctuation: boolean, piece: string): void => {
		if (!piece) return;
		const last = parts.at(-1);
		if (last && last.punctuation === punctuation) last.text += piece;
		else parts.push({ punctuation, text: piece });
	};
	let at = 0;
	for (const match of text.matchAll(PUNCTUATION)) {
		const index = match.index;
		const piece = match[0];
		const inNumber = /^[.,:]$/.test(piece) && /\d/.test(text[index - 1] ?? "") && /\d/.test(text[index + 1] ?? "");
		push(false, text.slice(at, index));
		push(!inNumber, piece);
		at = index + piece.length;
	}
	push(false, text.slice(at));
	return parts;
}

/** eSpeak's multi-letter phonemes as Kokoro writes them (misaki's table; eSpeak here gives no tie marks, so they are matched as pairs). */
const ESPEAK_TO_KOKORO: readonly (readonly [string, string])[] = [
	["aɪ", "I"],
	["aʊ", "W"],
	["dz", "ʣ"],
	["dʒ", "ʤ"],
	["eɪ", "A"],
	["oʊ", "O"],
	["əʊ", "Q"],
	["ts", "ʦ"],
	["tʃ", "ʧ"],
	["ɔɪ", "Y"],
];

/** eSpeak's IPA for one stretch of words, cleaned up for Kokoro's vocabulary. */
export function espeakToKokoro(ipa: string): string {
	// A word eSpeak reads in another language comes wrapped in flags: "(en)wˈiːkˈɛnd(fr)". The sounds stay, the flags go.
	let out = ipa.replace(/\([a-z]{2,3}(?:-[a-z0-9]+)*\)/gi, "");
	for (const [from, to] of ESPEAK_TO_KOKORO) out = out.replaceAll(from, to);
	// Liaison and elision marks ("le-z", "ʒə-"): Kokoro was trained without them.
	return out.replace(/-/g, "");
}

export type Phonemize = (text: string, language: string) => Promise<readonly string[]>;

/** A sentence's phonemes for an Italian or French voice. */
export async function phonemizeForKokoro(text: string, language: "it" | "fr", phonemize: Phonemize): Promise<string> {
	const parts = splitPunctuation(normalizeForEspeak(text));
	const pieces = await Promise.all(
		parts.map(async (part) => (part.punctuation ? part.text : espeakToKokoro((await phonemize(part.text, language)).join(" ")))),
	);
	return pieces.join("").trim();
}

/**
 * Some voices (Italian `if_sara`) peak above full scale, which clips audibly.
 * Over the ceiling, the whole sentence is scaled down: quieter, never distorted.
 */
export function limitPeak(samples: Float32Array, ceiling = 0.97): Float32Array {
	let peak = 0;
	for (const s of samples) if (Math.abs(s) > peak) peak = Math.abs(s);
	if (!Number.isFinite(peak) || peak <= ceiling) return samples;
	const scale = ceiling / peak;
	for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * scale;
	return samples;
}
