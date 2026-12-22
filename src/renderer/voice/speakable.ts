/**
 * What of an assistant's markdown is worth saying out loud: the prose. Code
 * blocks, tables, links' addresses, file paths and math are dropped; headings
 * and list items become sentences of their own. Pure, so it is tested
 * without a window.
 */

const FENCE = /^\s*(```|~~~)/;
const TABLE_ROW = /^\s*\|.*\|?\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
/** A path with at least one separator: `src/main/x.ts`, `C:\Users\me`, `./foo`, `~/x`. */
const PATH = /(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])?(?:[\w@.+-]+[\\/])+[\w@.+-]*/g;
const URL = /\b(?:https?:\/\/|www\.)[^\s)>\]]+/gi;
/** Inline code that is a command, a path or anything long: not something to read out. */
const CODE_NOT_A_WORD = /[\\/=(){}<>;|$]|\s.*\s|^.{40,}$/;

/** Ends a sentence so that two lines do not run together when spoken. */
function sentence(line: string): string {
	const trimmed = line.trim();
	if (!trimmed) return "";
	return /[.!?…:;,]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function inline(text: string): string {
	return (
		text
			// Images say nothing; links say their text.
			.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
			.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/<(https?:[^>]+)>/g, "")
			.replace(URL, "")
			// Math, inline and display.
			.replace(/\$\$[^$]*\$\$/g, "")
			.replace(/(^|[^\\$\d])\$[^$\n]+\$(?!\d)/g, "$1")
			// Inline code: a single word is read, anything else is dropped.
			.replace(/`([^`]*)`/g, (_m, code: string) => (CODE_NOT_A_WORD.test(code) ? "" : code.replace(/[._-]/g, " ").trim()))
			.replace(PATH, (match) => (/[\\/]/.test(match) ? "" : match))
			// Emphasis and strike-through keep their words.
			.replace(/(\*\*|__)(.+?)\1/g, "$2")
			.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,;:!?)]|$)/g, "$1$2")
			.replace(/~~(.+?)~~/g, "$1")
			.replace(/<\/?[a-z][^>]*>/gi, "")
			.replace(/[`*#|<>]/g, "")
			.replace(/\s*(→|->|=>)\s*/g, " to ")
	);
}

export function toSpeakable(markdown: string): string {
	const out: string[] = [];
	let fenced = false;
	for (const raw of markdown.split(/\r?\n/)) {
		if (FENCE.test(raw)) {
			fenced = !fenced;
			continue;
		}
		if (fenced || TABLE_ROW.test(raw) || RULE.test(raw)) continue;
		let line = raw
			.replace(/^\s*#{1,6}\s+/, "")
			.replace(/^\s*>+\s?/, "")
			.replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "");
		line = inline(line);
		const said = sentence(line.replace(/\s+/g, " "));
		if (said && /[\p{L}\p{N}]/u.test(said)) out.push(said);
	}
	return out
		.join(" ")
		.replace(/\s+([.,;:!?])/g, "$1")
		.replace(/([.,;:!?])\1+/g, "$1")
		.replace(/\(\s*\)/g, "")
		.replace(/\s{2,}/g, " ")
		.trim();
}

/** Words whose dot does not end a sentence. */
const NOT_AN_END = /(?:^|\s)(?:\d+|e\.g|i\.e|vs|mr|mrs|ms|dr|cf|approx|no|st)\.$/i;

/** Splits speakable text into sentences (the unit an engine speaks). */
export function splitSentences(text: string): string[] {
	const out: string[] = [];
	let start = 0;
	const re = /[.!?…]+["'”’)\]]*(?=\s|$)/g;
	for (let match = re.exec(text); match; match = re.exec(text)) {
		const end = match.index + match[0].length;
		if (NOT_AN_END.test(text.slice(start, match.index + 1))) continue;
		const part = text.slice(start, end).trim();
		if (part) out.push(part);
		start = end;
	}
	const rest = text.slice(start).trim();
	if (rest) out.push(rest);
	return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/**
 * The next sentences of a reply that is still arriving. `from` is where the
 * last call stopped in the raw markdown; the result says where this one
 * stopped. Nothing is taken from inside a code block that is still open, or
 * from a line still being written, unless the reply is `final`.
 */
export function takeSentences(raw: string, from: number, final: boolean): { readonly sentences: string[]; readonly upTo: number } {
	if (from >= raw.length) return { sentences: [], upTo: raw.length };
	const rest = raw.slice(from);
	let boundary = 0;
	let fenceStart = -1;
	let offset = 0;
	const lines = rest.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const complete = i < lines.length - 1;
		const lineEnd = offset + line.length + (complete ? 1 : 0);
		if (complete) {
			if (FENCE.test(line)) {
				if (fenceStart < 0) fenceStart = offset;
				else {
					fenceStart = -1;
					boundary = lineEnd;
				}
			} else if (fenceStart < 0) boundary = lineEnd;
		} else if (fenceStart < 0 && !/^\s*(`|~|\|)/.test(line)) {
			// The line being written: up to its last finished sentence.
			const re = /[.!?…]+["'”’)\]]*\s+/g;
			let lastEnd = -1;
			for (let match = re.exec(line); match; match = re.exec(line)) {
				if (!NOT_AN_END.test(line.slice(0, match.index + 1))) lastEnd = match.index + match[0].length;
			}
			if (lastEnd > 0) boundary = offset + lastEnd;
		}
		offset = lineEnd;
	}
	if (final) boundary = rest.length;
	if (boundary === 0) return { sentences: [], upTo: from };
	return { sentences: splitSentences(toSpeakable(rest.slice(0, boundary))), upTo: from + boundary };
}

export type ToolCall = { readonly name: string; readonly input: Readonly<Record<string, unknown>> };

type Kind = "edit" | "command" | "read" | "web" | "agent" | "skip" | "other";

function kindOf(name: string): Kind {
	const n = name.toLowerCase();
	if (/todo|askuserquestion|ask_question|send_message|exitplanmode/.test(n)) return "skip";
	if (/edit|write|patch|replace|file_change|create_file|notebook/.test(n)) return "edit";
	if (/bash|shell|command|exec|powershell|terminal/.test(n)) return "command";
	if (/web|fetch|browse|url|search_web/.test(n)) return "web";
	if (/agent|task|subagent/.test(n)) return "agent";
	if (/read|view|glob|grep|search|list|find|ls|open_file/.test(n)) return "read";
	return "other";
}

const count = (n: number, one: string, many: string): string => (n === 1 ? one : many.replace("#", String(n)));

/**
 * What the agent did with its tools, as one short sentence ("Edited 3 files
 * and ran a command."). The calls themselves are never read out.
 */
export function toolPhrase(calls: readonly ToolCall[]): string {
	const order: Kind[] = [];
	const counts = new Map<Kind, number>();
	const files = new Set<string>();
	for (const call of calls) {
		const kind = kindOf(call.name);
		if (kind === "skip") continue;
		if (!counts.has(kind)) order.push(kind);
		counts.set(kind, (counts.get(kind) ?? 0) + 1);
		if (kind === "edit") {
			const path = call.input["file_path"] ?? call.input["path"] ?? call.input["notebook_path"];
			files.add(typeof path === "string" ? path : `#${files.size}`);
		}
	}
	const parts = order.map((kind) => {
		const n = counts.get(kind) ?? 0;
		switch (kind) {
			case "edit":
				return count(files.size || n, "edited a file", "edited # files");
			case "command":
				return count(n, "ran a command", "ran # commands");
			case "read":
				return count(n, "looked at a file", "looked through some files");
			case "web":
				return "searched the web";
			case "agent":
				return count(n, "started a helper", "started # helpers");
			default:
				return count(n, "used a tool", "used # tools");
		}
	});
	if (parts.length === 0) return "";
	const text = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
	return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** Talk mode: replies longer than this (in prose) are summarized rather than read in full. */
export const LONG_REPLY_CHARS = 600;

/** The first sentences of a long reply, for when the summary cannot be had. */
export function opening(prose: string, maxChars = 320): string {
	const out: string[] = [];
	let length = 0;
	for (const s of splitSentences(prose)) {
		if (out.length > 0 && length + s.length > maxChars) break;
		out.push(s);
		length += s.length + 1;
	}
	return out.join(" ");
}

/**
 * Whisper, given silence or breathing, tends to "hear" a stock phrase from
 * subtitles. Those never become a message.
 */
export function isLikelyNoise(text: string): boolean {
	const t = text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^\p{L}\p{N}\s']/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (t.length < 2) return true;
	if (/amara\.?org|sottotitoli|sous titres|subtitles by|thanks for watching|thank you for watching|grazie per la visione|merci d avoir regarde/.test(t)) return true;
	return ["you", "thank you", "thanks", "bye", "uh", "um", "hmm", "grazie", "merci", "ok"].includes(t);
}
