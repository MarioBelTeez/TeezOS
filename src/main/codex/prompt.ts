/**
 * Whether the prompt in a Codex log is the one a command gave it.
 *
 * Shells change a prompt on its way: quotes and doubled backslashes go, white
 * space moves, and a pipe can garble letters outside ASCII. Nothing else is
 * forgiven: `10+5` and `10-5` are two prompts.
 */

/** A prompt as written, and as it is once a shell took its quotes. */
export type Prompt = { readonly exact: string; readonly plain: string };

/** Fewer letters than this prove nothing, unless they are the whole prompt. */
export const MIN_LETTERS = 12;

const spaced = (value: string): string => value.replace(/[ \t\r\n\f\v]+/g, " ").trim();
export const plainOf = (value: string): string =>
	spaced(value.normalize("NFC").replace(/[‘’‚“”„]/g, "'").replace(/[–—]/g, "-").replace(/\\*["'`]/g, "").replace(/\\+/g, "\\"));
export const promptOf = (value: string): Prompt => ({ exact: spaced(value.normalize("NFC")), plain: plainOf(value) });
export const lettersIn = (value: string): number => value.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

const WINDOWS_1252 = new TextDecoder("windows-1252");

/** The prompt after a pipe with another encoding: UTF-8 read as Windows' own, or question marks where a letter is not known. */
function isGarbled(own: string, said: string): boolean {
	if (!/[^\x00-\x7f]/.test(own)) return false;
	if (said === spaced(WINDOWS_1252.decode(Buffer.from(own)))) return true;
	// Question marks fit any letters: what is left of the others has to be proof enough.
	if ((own.match(/[a-z0-9]/gi)?.length ?? 0) < MIN_LETTERS) return false;
	let at = 0;
	for (const char of own) {
		if (said.startsWith(char, at)) {
			at += char.length;
			continue;
		}
		if (char <= "\x7f") return false;
		// One for the letter, or for each of its bytes.
		const bytes = Buffer.byteLength(char);
		const marks = /^(?:\?+|\uFFFD+)/.exec(said.slice(at, at + bytes))?.[0].length ?? 0;
		if (marks === 0) return false;
		at += marks === bytes ? bytes : Math.min(marks, char.length);
	}
	return at === said.length;
}

/** 3 the prompt as written, 2 as a shell may have left it, 0 another prompt. */
export function likeness(own: Prompt, said: Prompt): 0 | 2 | 3 {
	if (own.exact === said.exact) return 3;
	return own.plain === said.plain || isGarbled(own.plain, said.plain) ? 2 : 0;
}

/**
 * A prompt with variables in it, by the fixed words around them: the first
 * begins the prompt and the last ends it ("" where a variable does).
 */
export function fits(parts: readonly string[], { plain }: Prompt): boolean {
	if (!plain.startsWith(parts[0] ?? "")) return false;
	let from = (parts[0] ?? "").length;
	for (const part of parts.slice(1, -1)) {
		const at = plain.indexOf(part, from);
		if (at < 0) return false;
		from = at + part.length;
	}
	const last = parts.length > 1 ? parts.at(-1)! : "";
	return plain.length - last.length >= from && plain.endsWith(last);
}

/** `piped`: what the log says was piped besides the prompt. `file`: which of the texts expected there that is, or -1. */
export type Match = { readonly level: 2 | 3; readonly piped: Prompt | null; readonly file: number };

/**
 * Whether a call asked what the log says: its prompt, or the fixed words of
 * it, and what was piped to it besides. Codex writes that after the prompt, as
 * `<stdin>`. `files` is what that may be; [] when the call names no file, or
 * one that is empty or not known.
 */
export function matchOf(words: Prompt | readonly string[], files: readonly Prompt[], pipes: boolean, said: Prompt): Match | null {
	const own = (prompt: Prompt): 0 | 2 | 3 => ("exact" in words ? likeness(words, prompt) : fits(words, prompt) ? 2 : 0);
	const whole = own(said);
	if (whole && files.length === 0) return { level: whole, piped: null, file: -1 };
	if (!pipes) return null;
	// The prompt may speak of `<stdin>` itself.
	for (let at = said.exact.indexOf("<stdin>"), tries = 0; at >= 0 && tries < 5; at = said.exact.indexOf("<stdin>", at + 1), tries++) {
		const level = own(promptOf(said.exact.slice(0, at)));
		if (!level) continue;
		const piped = promptOf(said.exact.slice(at + 7).replace(/<\/stdin>$/, ""));
		const file = files.findIndex((each) => likeness(each, piped) > 0);
		if (file >= 0 || files.length === 0) return { level, piped, file };
	}
	return null;
}
