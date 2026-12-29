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

/** What a pipe with another encoding can make of one character: question marks, or a sign for each of its bytes. */
function garbledAt(char: string, said: string, at: number): number {
	const bytes = Buffer.byteLength(char);
	const marks = /^(?:\?+|\uFFFD+)/.exec(said.slice(at, at + bytes))?.[0].length ?? 0;
	if (marks > 0) return marks === bytes ? bytes : Math.min(marks, char.length);
	// The letters, signs and line drawings of the old one-byte code pages.
	return new RegExp(`^[\\u0080-\\u25FF]{${bytes}}`).test(said.slice(at, at + bytes)) ? bytes : 0;
}

function isGarbled(own: string, said: string): boolean {
	if (!/[^\x00-\x7f]/.test(own)) return false;
	let at = 0;
	for (const char of own) {
		if (said.startsWith(char, at)) at += char.length;
		else {
			const taken = char > "\x7f" ? garbledAt(char, said, at) : 0;
			if (taken === 0) return false;
			at += taken;
		}
	}
	return at === said.length;
}

/** 3 the prompt as written, 2 as a shell may have left it, 0 another prompt. */
export function likeness(own: Prompt, said: Prompt): 0 | 2 | 3 {
	if (own.exact === said.exact) return 3;
	return own.plain === said.plain || isGarbled(own.plain, said.plain) ? 2 : 0;
}

/** What Codex was piped besides its prompt: it writes that after it, as `<stdin>`. Null when the log's prompt is not that. */
export function pipedAfter(own: Prompt, said: Prompt): { readonly level: 2 | 3; readonly piped: Prompt } | null {
	for (let at = said.exact.indexOf("<stdin>"), tries = 0; at >= 0 && tries < 5; at = said.exact.indexOf("<stdin>", at + 1), tries++) {
		const level = likeness(own, promptOf(said.exact.slice(0, at)));
		if (level) return { level, piped: promptOf(said.exact.slice(at + 7).replace(/<\/stdin>$/, "")) };
	}
	return null;
}

/**
 * A prompt with variables in it, by the fixed words around them: the first
 * begins the prompt and the last ends it ("" where a variable does).
 */
export function fits(parts: readonly string[], said: Prompt, pipes: boolean): boolean {
	const { plain } = said;
	if (!plain.startsWith(parts[0] ?? "")) return false;
	let from = (parts[0] ?? "").length;
	for (const part of parts.slice(1, -1)) {
		const at = plain.indexOf(part, from);
		if (at < 0) return false;
		from = at + part.length;
	}
	const last = parts.length > 1 ? parts.at(-1)! : "";
	const ends = (text: string): boolean => text.length - last.length >= from && text.endsWith(last);
	if (ends(plain)) return true;
	const piped = pipes ? plain.indexOf(" <stdin>", from) : -1;
	return piped >= 0 && ends(plain.slice(0, piped));
}
