/**
 * Options for `remark-math`. `remark-math`'s built-in single-`$` parser treats any
 * two `$` on a paragraph (e.g. `$200/mo ... $0.05`) as LaTeX math, eating spaces and
 * dollar signs. Keep `singleDollarTextMath: false` in `remark-math` and let
 * `normalizeMathDelimiters` promote genuine `$...$` inline math (plus `\(...\)` and
 * `\[...\]`) into `$$...$$` with currency, shell-variable, code, and GFM-table guards.
 */
export const REMARK_MATH_OPTIONS = { singleDollarTextMath: false } as const;

/**
 * Matches fenced code blocks (3+ backticks or tildes, including unclosed streaming
 * fences at the end of a partial message) and multi-backtick inline code spans.
 */
const CODE_OR_FENCE =
	/(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*\r?(?=\n|$)|$)|(`+)(?!`)[^\r\n]+?(?<!`)\2(?!`)/g;

/** Ordinal suffixes allowed immediately after a closing `$`, e.g. `$n$th` or `$n$ème`. */
const ORDINAL_SUFFIX = /^(?:th|st|nd|rd|e|er|re|ème|eme|ième|ieme)(?![A-Za-zÀ-ÿ])/i;

/** Currency rate / unit right after a leading number, e.g. `$200/mo`, `$10 USD`. */
const CURRENCY_RATE =
	/^\d[\d,.]*\s*(?:\/(?:mo|month|yr|year|wk|week|day|hr|hour|user|seat|call|tok|token)s?\b|\b(?:usd|eur|gbp|cad|aud)\b)/i;

function isTableLineAt(text: string, pos: number): boolean {
	const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
	const lineEndIdx = text.indexOf("\n", pos);
	const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
	const line = text.slice(lineStart, lineEnd).trimStart();
	return line.startsWith("|") && line.indexOf("|", 1) !== -1;
}

/**
 * Inside a GFM table row, `remark-gfm` splits cells on `|` before `remark-math` runs,
 * breaking `$|x|$` and `$\|u\|$`. Replace `\|` with `\Vert ` and `|` with `\vert `.
 */
function escapePipesForTable(math: string): string {
	let out = "";
	for (let i = 0; i < math.length; i++) {
		if (math[i] === "\\" && i + 1 < math.length) {
			out += math[i + 1] === "|" ? "\\Vert " : math[i]! + math[i + 1]!;
			i++;
		} else if (math[i] === "|") {
			out += "\\vert ";
		} else {
			out += math[i]!;
		}
	}
	return out;
}

/** Rejects prose spans that happen to sit between two currency/quote `$` signs. */
function looksLikeCurrencyOrProse(inner: string): boolean {
	if (inner.length === 0 || /^\s|\s$/.test(inner)) return true;
	if ((inner.match(/"/g)?.length ?? 0) % 2 === 1) return true;
	if (CURRENCY_RATE.test(inner)) return true;
	if (/^\d/.test(inner)) {
		const stripped = inner.replace(/\\text\s*\{[^}]*\}|\\[A-Za-z]+/g, " ");
		if (/\b[A-Za-z]{2,}\s+[A-Za-z]{2,}\b/.test(stripped)) return true;
		if (/^\d[\d,.]*\s+(?:and|or|to|in|for|per|at|on|with|from|vs)\b/i.test(stripped)) return true;
	}
	return false;
}

function normalizeProseSegment(text: string): string {
	let out = "";
	let i = 0;
	const n = text.length;

	while (i < n) {
		const ch = text[i]!;

		// 1. Escaped `\\`, `\$`, or LaTeX `\[...\]` / `\(...\)` delimiters.
		if (ch === "\\" && i + 1 < n) {
			const next = text[i + 1]!;
			if (next === "\\" || next === "$") {
				out += ch + next;
				i += 2;
				continue;
			}
			if (next === "[") {
				const close = text.indexOf("\\]", i + 2);
				if (close !== -1) {
					const inner = text.slice(i + 2, close);
					if (/^\r?\n[\s\S]*\n$/.test(inner)) {
						out += `$$${inner}$$`;
					} else {
						const atLineStart = i === 0 || text[i - 1] === "\n";
						const afterClose = text[close + 2];
						const atLineEnd = close + 2 >= n || afterClose === "\n" || (afterClose === "\r" && text[close + 3] === "\n");
						out += `${atLineStart ? "" : "\n"}$$\n${inner.trim()}\n$$${atLineEnd ? "" : "\n"}`;
					}
					i = close + 2;
					continue;
				}
			}
			if (next === "(") {
				const close = text.indexOf("\\)", i + 2);
				if (close !== -1) {
					let inner = text.slice(i + 2, close).trim();
					if (isTableLineAt(text, i)) inner = escapePipesForTable(inner);
					out += `$$${inner}$$`;
					i = close + 2;
					continue;
				}
			}
		}

		// 2. Existing `$$...$$` (expand standalone single-line `$$...$$` into display math).
		if (ch === "$" && i + 1 < n && text[i + 1] === "$") {
			let k = i + 2;
			let close = -1;
			while (k + 1 < n) {
				if (text[k] === "\\") {
					k += 2;
					continue;
				}
				if (text[k] === "$" && text[k + 1] === "$") {
					close = k;
					break;
				}
				k++;
			}
			if (close !== -1) {
				const inner = text.slice(i + 2, close);
				if (!inner.includes("\n")) {
					const lineStart = text.lastIndexOf("\n", i - 1) + 1;
					const lineEndIdx = text.indexOf("\n", close + 2);
					const lineEnd = lineEndIdx === -1 ? n : lineEndIdx;
					const before = text.slice(lineStart, i);
					const after = text.slice(close + 2, lineEnd);
					const hasCR = after.endsWith("\r");
					if (/^[ \t]*(?:>[ \t]*)*$/.test(before) && /^[ \t]*\r?$/.test(after) && inner.trim().length > 0) {
						const nl = hasCR ? "\r\n" : "\n";
						out += `$$${nl}${before}${inner.trim()}${nl}${before}$$${hasCR ? "\r" : ""}`;
						i = lineEnd;
						continue;
					}
					if (isTableLineAt(text, i)) {
						out += `$$${escapePipesForTable(inner)}$$`;
						i = close + 2;
						continue;
					}
				}
				out += text.slice(i, close + 2);
				i = close + 2;
				continue;
			}
		}

		// 3. Single-dollar `$...$` inline math on a single line.
		if (ch === "$") {
			const prev = i > 0 ? text[i - 1]! : "";
			const next = i + 1 < n ? text[i + 1]! : "";
			const canOpen = next !== "" && next !== "$" && !/\s/.test(next) && prev !== "$" && !/[0-9A-Za-z]/.test(prev);

			if (canOpen) {
				let k = i + 1;
				let close = -1;
				while (k < n && text[k] !== "\n" && text[k] !== "\r") {
					if (text[k] === "\\" && k + 1 < n && text[k + 1] !== "\n" && text[k + 1] !== "\r") {
						k += 2;
						continue;
					}
					if (text[k] === "$") {
						close = k;
						break;
					}
					k++;
				}

				if (close > i + 1) {
					const beforeClose = text[close - 1]!;
					const afterSlice = text.slice(close + 1);
					const afterChar = afterSlice[0] ?? "";
					const validCloseBoundary =
						!/\s/.test(beforeClose) &&
						afterChar !== "$" &&
						(!/[0-9A-Za-z_]/.test(afterChar) || ORDINAL_SUFFIX.test(afterSlice));

					if (validCloseBoundary) {
						let inner = text.slice(i + 1, close);
						if (!looksLikeCurrencyOrProse(inner)) {
							if (isTableLineAt(text, i)) inner = escapePipesForTable(inner);
							out += `$$${inner}$$`;
							i = close + 1;
							continue;
						}
					}
				}
			}
		}

		out += ch;
		i++;
	}

	return out;
}

/**
 * Normalizes LaTeX delimiters (`$...$`, `\(...\)`, `\[...\]`, and standalone-line
 * `$$...$$`) into `remark-math`'s `$$...$$` inline and display forms while leaving
 * code blocks, inline code, currency (`$200/mo ... $0.05`), and shell variables intact.
 */
export function normalizeMathDelimiters(text: string): string {
	if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return text;

	let out = "";
	let last = 0;
	for (const match of text.matchAll(CODE_OR_FENCE)) {
		const idx = match.index ?? 0;
		if (idx > last) out += normalizeProseSegment(text.slice(last, idx));
		out += match[0];
		last = idx + match[0].length;
	}
	if (last < text.length) out += normalizeProseSegment(text.slice(last));
	return out;
}
