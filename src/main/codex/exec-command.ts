import { posix, win32 } from "node:path";

export type ExecCall = {
	readonly kind: "run" | "review" | "resume";
	readonly model: string;
	readonly prompt: string | null;
	readonly promptFile: string | null;
	readonly cwd: string | null;
	readonly resumeId: string | null;
	readonly resumeLast: boolean;
};

export type ExecCommand = {
	readonly calls: readonly ExecCall[];
	/** Loops, functions and xargs can launch more than one run per call. */
	readonly open: boolean;
};

type Word = { text: string; dynamic: boolean };
type Input = { file: string | null; body: string | null };
type Part = { words: Word[]; input: Input; end: string };

function literal(word: Word | undefined): string | null {
	return word && !word.dynamic ? word.text : null;
}

/** A folder named from another one; null when it cannot be known from the command alone. */
function folderFrom(base: string | null, value: string | null): string | null {
	const path = normalizePath(value);
	if (!path || win32.isAbsolute(path)) return path;
	return base ? (/^[a-z]:/i.test(base) ? win32 : posix).join(base, path) : null;
}

function normalizePath(value: string | null): string | null {
	// A home folder is the shell's to know: better unknown than wrong.
	if (!value || value.startsWith("~")) return null;
	if (!/^\/[a-z]\//i.test(value)) return value;
	return value[1]!.toUpperCase() + ":" + value.slice(2).replaceAll("/", "\\");
}

// Keep substitutions opaque. Separators inside a prompt must never start another run.
function readWord(source: string, start: number): { word: Word; next: number } {
	let text = "";
	let dynamic = false;
	let quote = "";
	const outerQuotes: string[] = [];
	let i = start;
	let from = i;
	while (i < source.length) {
		const c = source[i]!;
		const next = source[i + 1] ?? "";
		if (!quote && !outerQuotes.length && /[\s;&|()<>]/.test(c)) break;
		if (quote !== "'" && (c === "\\" || c === "`") && next) {
			if (next === "\n" || /["$`]/.test(next) || (!quote && /[\s';&|()<>#]/.test(next))) {
				text += source.slice(from, i) + (next === "\n" ? "" : next);
				i += 2;
				from = i;
				continue;
			}
		}
		if (quote === "'" && c === "'" && next === "'") {
			text += source.slice(from, i) + "'";
			i += 2;
			from = i;
			continue;
		}
		if (c === quote || (!quote && (c === "'" || c === '"'))) {
			text += source.slice(from, i);
			quote = quote ? "" : c;
			from = ++i;
			continue;
		}
		if (quote !== "'" && c === "$" && /[\w{(@?]/.test(next)) {
			dynamic = true;
			if (next === "(") {
				outerQuotes.push(quote);
				quote = "";
				i++;
			}
		} else if (!quote && outerQuotes.length) {
			if (c === "(") outerQuotes.push("");
			if (c === ")") quote = outerQuotes.pop()!;
		}
		i++;
	}
	text += source.slice(from, i);
	return { word: { text, dynamic: dynamic || /%\w+%|^%%?\w$/.test(text) }, next: i };
}

type Heredoc = { delimiter: string; input: Input; tabs: boolean };

// The shell reads all queued heredocs after the command line, in order.
function readHeredoc(source: string, start: number, doc: Heredoc): number {
	let line = start;
	while (line < source.length) {
		const newline = source.indexOf("\n", line);
		const stop = newline < 0 ? source.length : newline;
		const value = source.slice(line, stop);
		if ((doc.tabs ? value.replace(/^\t+/, "") : value) === doc.delimiter) {
			const body = source.slice(start, Math.max(start, line - 1));
			doc.input.body = doc.tabs ? body.replace(/^\t+/gm, "") : body;
			return stop + 1;
		}
		line = stop + 1;
	}
	return source.length;
}

function splitCommands(source: string): Part[] {
	const parts: Part[] = [];
	let words: Word[] = [];
	let input: Input = { file: null, body: null };
	let redirect = "";
	const pending: Heredoc[] = [];
	let i = 0;
	while (i < source.length) {
		const c = source[i]!;
		if ((c === "\\" || c === "`") && source[i + 1] === "\n") {
			i += 2;
			continue;
		}
		const cmdComment = !words.length && (source.startsWith("::", i) || /^@?rem\s/i.test(source.slice(i, i + 5)));
		if (c === "#" || cmdComment) {
			const end = source.indexOf("\n", i);
			i = end < 0 ? source.length : end;
			continue;
		}
		if (source.startsWith("<#", i)) {
			const end = source.indexOf("#>", i + 2);
			i = end < 0 ? source.length : end + 2;
			continue;
		}
		if ("\n;&|()".includes(c) || ("{}".includes(c) && !source.startsWith("{}", i))) {
			let end = c;
			i++;
			if ((c === "&" || c === "|") && source[i] === c) end += source[i++];
			parts.push({ words, input, end });
			words = [];
			input = { file: null, body: null };
			redirect = "";

			if (c === "\n" && pending.length) {
				for (const doc of pending) i = readHeredoc(source, i, doc);
				pending.length = 0;
			}
			continue;
		}
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (/\d/.test(c) && source[i + 1] === ">") i++;
		if (source[i] === "<" || source[i] === ">") {
			redirect = source[i++]!;
			if (source[i] === redirect || source[i] === "&") redirect += source[i++];
			if (redirect === "<<" && source[i] === "-") redirect += source[i++];
			continue;
		}
		const { word, next } = readWord(source, i);
		i = next;
		if (redirect === "<") input = { file: normalizePath(literal(word)), body: null };
		else if (redirect === "<<" || redirect === "<<-") {
			input = { file: null, body: null };
			pending.push({ delimiter: word.text, input, tabs: redirect === "<<-" });
		} else if (!redirect) words.push(word);
		redirect = "";
	}
	if (words.length) parts.push({ words, input, end: "" });
	return parts;
}

const takesValue = new Set([
	"-m", "--model", "-c", "--config", "-C", "--cd", "-p", "--profile", "-s", "--sandbox",
	"-a", "--ask-for-approval", "-i", "--image", "-o", "--output-last-message", "--output-schema",
	"--color", "--add-dir", "--enable", "--disable", "--local-provider", "--base", "--commit", "--title",
]);

function parseCall(words: Word[], start: number, cwd: string | null, input: Input): ExecCall | null {
	let exec = false;
	let options = true;
	let model = "";
	let kind: ExecCall["kind"] = "run";
	let resumeLast = false;
	const positional: Word[] = [];
	for (let i = start; i < words.length; i++) {
		const word = words[i]!;
		const arg = word.text;
		if (options && arg === "--") {
			options = false;
			continue;
		}
		if (options && arg.startsWith("-") && arg !== "-") {
			if (["--help", "-h", "--version", "-V"].includes(arg)) return null;
			if (arg === "--last") resumeLast = true;
			const eq = arg.indexOf("=");
			const flag = eq < 0 ? arg : arg.slice(0, eq);
			if (!takesValue.has(flag)) continue;
			const value = eq < 0 ? literal(words[++i]) : word.dynamic ? null : arg.slice(eq + 1);
			if (flag === "-m" || flag === "--model") model = value ?? "";
			if (flag === "-C" || flag === "--cd") cwd = folderFrom(cwd, value);
			if (flag === "-c" || flag === "--config") {
				if (value && /^model\s*=/.test(value)) model = value.slice(value.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
			}
			continue;
		}
		if (!exec) {
			if (arg !== "exec" && arg !== "e") return null;
			exec = true;
		} else if (options && kind === "run" && !positional.length && (arg === "review" || arg === "resume")) {
			kind = arg;
		} else {
			if (options && !positional.length && arg === "help") return null;
			positional.push(word);
		}
	}
	if (!exec) return null;
	const resumeId = kind === "resume" && !resumeLast ? literal(positional.shift()) : null;
	const prompt = positional.length && positional[0]!.text !== "-" ? literal(positional[0]) : input.body;
	return { kind, model, prompt, cwd, promptFile: input.file, resumeId, resumeLast };
}

const xargsValues = new Set(["-n", "-P", "-I", "-L", "-s", "-d", "-a", "-E", "--max-args", "--max-procs"]);

/** Words a command can follow and still be the command that runs. */
const PASS_THROUGH = new Set(["env", "then", "else", "if", "!", "time", "nohup", "exec", "command", "winpty"]);

function unwrap(words: Word[]): { start: number; repeat: boolean } {
	let start = 0;
	let repeat = false;
	let replacement = "";
	while (start < words.length) {
		const name = words[start]!.text;
		if (/^[a-z_]\w*=/i.test(name) || PASS_THROUGH.has(name)) start++;
		else if (name === "timeout") {
			for (start++; words[start]?.text.startsWith("-"); start++) if (/^-[ks]$/.test(words[start]!.text)) start++;
			start++;
		}
		else if (name === "npx" || name === "xargs") {
			if (name === "xargs") repeat = true;
			start++;
			while (words[start]?.text.startsWith("-")) {
				const flag = words[start++]!.text;
				if (name === "xargs" && flag.startsWith("-I")) replacement = flag.slice(2) || words[start]?.text || "";
				if (name === "xargs" && xargsValues.has(flag)) start++;
			}
		} else break;
	}
	if (replacement) {
		for (const word of words) if (word.text.includes(replacement)) word.dynamic = true;
	}
	return { start, repeat };
}

/** Null when the command runs neither codex exec nor its alias codex e. */
export function parseExecCommand(command: string): ExecCommand | null {
	const parts = splitCommands(command.replaceAll("\r\n", "\n"));
	const calls: ExecCall[] = [];
	let open = false;
	let cwd: string | null = null;
	let repeating = false;
	let pendingLoop = false;
	const scopes: { cwd: string | null; repeating: boolean }[] = [];
	for (const [index, { words, input, end }] of parts.entries()) {
		// cmd's FOR ... IN (...) DO runs one command. Bash's do block lasts until done.
		const isDo = words[0]?.text.toLowerCase() === "do";
		const cmdLoop = isDo && parts[index - 1]?.end === ")";
		if (isDo) {
			if (!cmdLoop) {
				scopes.push({ cwd, repeating });
				repeating = true;
			}
			pendingLoop = false;
			words.shift();
		}
		const head = words[0]?.text.toLowerCase();
		if (head === "cd" && (end === "&&" || end === ";" || end === "\n")) {
			cwd = folderFrom(cwd, literal(words[words[1]?.text.toLowerCase() === "/d" ? 2 : 1]));
		}
		const { start, repeat } = unwrap(words);
		const executable = literal(words[start]);
		if (executable && /(?:^|[\\/])codex(?:\.exe|\.cmd)?$/i.test(executable)) {
			const call = parseCall(words, start + 1, cwd, input);
			if (call) {
				calls.push(call);
				open ||= repeating || repeat || cmdLoop;
			}
		}
		if (head && ["for", "while", "until", "foreach", "foreach-object", "function"].includes(head)) pendingLoop = true;
		if (end === "(" && words.length === 1 && parts[index + 1]?.end === ")" && !parts[index + 1]?.words.length) {
			pendingLoop = true; // name() { ... }
		}
		if (end === "(" || end === "{") {
			scopes.push({ cwd, repeating });
			repeating ||= cmdLoop;
			if (end === "{") {
				repeating ||= pendingLoop;
				pendingLoop = false;
			}
		} else if (end === ")" || end === "}" || head === "done") {
			const outer = scopes.pop();
			if (outer) ({ cwd, repeating } = outer);
		}
	}
	return calls.length ? { calls, open } : null;
}
