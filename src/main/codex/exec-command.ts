import { posix, win32 } from "node:path";

export type ExecCall = {
	readonly kind: "run" | "review" | "resume";
	readonly model: string;
	readonly prompt: string | null;
	/** The literal fragments of an interpolated prompt in their order, when it has any: "" first or last where an expansion begins or ends it. */
	readonly promptParts: readonly string[] | null;
	readonly promptFile: string | null;
	/** Where Codex works. */
	readonly cwd: string | null;
	/** Where the shell is, which is where it looks for `promptFile`: `-C` moves only Codex. */
	readonly shellCwd: string | null;
	readonly resumeId: string | null;
	readonly resumeLast: boolean;
};

export type ExecCommand = {
	readonly calls: readonly ExecCall[];
	/** Loops, functions and xargs can launch more than one run per call. */
	readonly open: boolean;
};

type Word = { text: string; dynamic: boolean; parts?: string[]; substitutions?: string[]; hereString?: boolean };
type Token = Word & { raw: string };
type Input = { file: string | null; body: Word | null };
type Part = { words: Token[]; input: Input; end: string };

function literal(word: Word | null | undefined): string | null {
	return word && !word.dynamic ? word.text : null;
}

// undefined is the caller's starting directory, null is an unknown cd target.
type Folder = { path: string; parent?: Folder } | null | undefined;

function folderFrom(base: Folder, value: string | null): Folder {
	if (!value) return null;
	const path = normalizePath(value) ?? value;
	if (base === undefined || win32.isAbsolute(path) || path.startsWith("~")) return { path };
	return base && { path, parent: base };
}

// Materialize once per call. Joining after each cd repeatedly copies a growing path.
function folderPath(folder: Folder): string | null {
	if (!folder) return null;
	if (!folder.parent) return folder.path;
	const paths = [folder.path];
	while (folder.parent) {
		folder = folder.parent;
		paths.push(folder.path);
	}
	const format = /^[a-z]:/i.test(folder.path) || folder.path.includes("\\") ? win32 : posix;
	const path = paths.reverse().join(format.sep);
	return win32.isAbsolute(folder.path) ? format.normalize(path) : path;
}

function normalizePath(value: string | null): string | null {
	// A home folder is the shell's to know: better unknown than wrong.
	if (!value || value.startsWith("~")) return null;
	if (!/^\/[a-z]\//i.test(value)) return value;
	return value[1]!.toUpperCase() + ":" + value.slice(2).replaceAll("/", "\\");
}

// Match nested expansions iteratively, even for incomplete or deeply nested input.
function expansionEnd(source: string, start: number): number {
	const closes = [source[start + 1] === "(" ? ")" : "}"];
	const quotes = [""];
	let quote = "";
	for (let i = start + 2; i < source.length; i++) {
		const c = source[i]!;
		if (quote !== "'" && (c === "\\" || c === "`")) {
			i++;
		} else if (c === quote || (!quote && (c === "'" || c === '"'))) {
			quote = quote ? "" : c;
		} else if (quote !== "'" && c === "$" && (source[i + 1] === "(" || source[i + 1] === "{")) {
			closes.push(source[++i] === "(" ? ")" : "}");
			quotes.push(quote);
			quote = "";
		} else if (!quote && c === "(" && closes.at(-1) === ")") {
			closes.push(")");
			quotes.push("");
		} else if (!quote && c === closes.at(-1)) {
			closes.pop();
			if (!closes.length) return i + 1;
			quote = quotes.pop()!;
		}
	}
	return -1;
}

const variable = /\$(?:(?:env|global|script|local|private):\w+|[a-z_]\w*|[\d@?*#$!])|%\w+%/iy;

// Keep expansions separate from literal text. Only command positions may run their contents.
function readWord(source: string, start: number, mode: "word" | "body" | "cmd" = "word"): { word: Word; next: number } {
	const body = mode === "body";
	let text = "";
	let piece = "";
	let quote = "";
	const word: Word = { text: "", dynamic: false };
	let i = start;
	let from = i;
	while (i < source.length) {
		const c = source[i]!;
		const next = source[i + 1] ?? "";
		if (!body && !quote && /[\s;&|()<>]/.test(c)) break;
		if (quote !== "'" && (c === "\\" || c === "`") && next) {
			if (next === "\n" || /[$`]/.test(next) || (!body && (next === '"' || (!quote && /[\s';&|()<>#]/.test(next))))) {
				piece += source.slice(from, i) + (next === "\n" ? "" : next);
				i += 2;
				from = i;
				continue;
			}
		}
		if (quote === "'" && c === "'" && next === "'") {
			piece += source.slice(from, i) + "'";
			i += 2;
			from = i;
			continue;
		}
		// cmd /c "program "argument"" passes the inner quotes to the child shell.
		if (mode === "cmd" && quote === '"' && c === '"' && next && !/[\s;&|()<>]/.test(next)) {
			const end = source.indexOf('"', i + 1);
			i = end < 0 ? source.length : end + 1;
			continue;
		}
		if (!body && (c === quote || (!quote && (c === "'" || c === '"')))) {
			piece += source.slice(from, i);
			quote = quote ? "" : c;
			from = ++i;
			continue;
		}
		if (quote !== "'" && (c === "$" || (!body && c === "%"))) {
			let end = i;
			if (c === "$" && (next === "(" || next === "{")) {
				end = expansionEnd(source, i);
				if (end < 0) end = source.length;
				else if (next === "(" && !body) (word.substitutions ??= []).push(source.slice(i + 2, end - 1));
			} else {
				variable.lastIndex = i;
				if (variable.test(source)) end = variable.lastIndex;
			}
			if (end > i) {
				word.dynamic = true;
				piece += source.slice(from, i);
				if (piece.trim() || !word.parts) (word.parts ??= []).push(piece.trim());
				text += piece + source.slice(i, end);
				piece = "";
				from = i = end;
				continue;
			}
		}
		i++;
	}
	piece += source.slice(from, i);
	if (word.parts) {
		word.parts.push(piece.trim());
		if (!word.parts.some(Boolean)) delete word.parts;
	}
	word.text = text + piece;
	if (!body && /^%%?\w$/.test(word.text)) word.dynamic = true;
	return { word, next: i };
}

function bodyWord(body: string, expand: boolean): Word {
	return expand ? readWord(body, 0, "body").word : { text: body, dynamic: false };
}

type Heredoc = { delimiter: string; input: Input; tabs: boolean; expand: boolean };

// The shell reads all queued heredocs after the command line, in order.
function readHeredoc(source: string, start: number, doc: Heredoc): number {
	let line = start;
	while (line < source.length) {
		const newline = source.indexOf("\n", line);
		const stop = newline < 0 ? source.length : newline;
		const value = source.slice(line, stop);
		if ((doc.tabs ? value.replace(/^\t+/, "") : value) === doc.delimiter) {
			const body = source.slice(start, Math.max(start, line - 1));
			doc.input.body = bodyWord(doc.tabs ? body.replace(/^\t+/gm, "") : body, doc.expand);
			return stop + 1;
		}
		line = stop + 1;
	}
	return source.length;
}

const hereStart = /@(['"])[ \t]*\n/y;
const assignment = /\$\w+[ \t]*=(?!=)/y;

function readToken(source: string, start: number, words: Token[]): { word: Word; next: number } {
	if (source[start] === '"' && words.at(-1)?.text.toLowerCase() === "/c" && /(?:^|[\\/])cmd(?:\.exe)?$/i.test(words[0]!.text)) {
		return readWord(source, start, "cmd");
	}
	hereStart.lastIndex = start;
	const match = hereStart.exec(source);
	if (!match) return readWord(source, start);
	// The closing quote must start a line. Quotes inside the body are ordinary text.
	const from = hereStart.lastIndex;
	const end = source.indexOf("\n" + match[1] + "@", from - 1);
	if (end < 0) return { word: { text: "", dynamic: true, hereString: true }, next: source.length };
	const word = bodyWord(source.slice(from, end), match[1] === '"');
	word.hereString = true;
	return { word, next: end + 3 };
}

function splitCommands(source: string): Part[] {
	const parts: Part[] = [];
	let words: Token[] = [];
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
			const piped = end === "|" && words.length === 1 && words[0]!.hereString ? words[0]! : null;
			words = [];
			input = { file: null, body: piped };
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
			// Bash's here-string: the word is the input itself.
			if (redirect === "<<" && (source[i] === "-" || source[i] === "<")) redirect += source[i++];
			continue;
		}
		if (!words.length && !redirect && c === "$") {
			assignment.lastIndex = i;
			if (assignment.test(source)) {
				i = assignment.lastIndex;
				continue;
			}
		}
		const { word, next } = readToken(source, i, words);
		const raw = source.slice(i, next);
		i = next;
		if (redirect === "<") input = { file: normalizePath(literal(word)), body: null };
		else if (redirect === "<<<") input = { file: null, body: word };
		else if (redirect === "<<" || redirect === "<<-") {
			input = { file: null, body: null };
			const delimiter = raw.startsWith("\\") ? word.text.slice(1) : word.text;
			pending.push({ delimiter, input, tabs: redirect === "<<-", expand: raw === delimiter });
		} else if (!redirect) words.push({ ...word, raw });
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

function parseCall(words: Word[], start: number, cwd: Folder, input: Input): ExecCall | null {
	let exec = false;
	let options = true;
	let model = "";
	let kind: ExecCall["kind"] = "run";
	let resumeLast = false;
	const positional: Word[] = [];
	const shellCwd = folderPath(cwd);
	for (let i = start; i < words.length; i++) {
		const word = words[i]!;
		const arg = word.text;
		if (exec && word.hereString) {
			positional.push(word);
			continue;
		}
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
	const inline = positional[0];
	const prompt = inline && (inline.hereString || inline.text !== "-") ? inline : input.body;
	return {
		kind, model, prompt: literal(prompt),
		// Beside a file even a prompt of variables alone counts: the file is then not the prompt.
		promptParts: prompt?.parts ?? (prompt && prompt === inline && prompt.dynamic && input.file ? ["", ""] : null),
		cwd: folderPath(cwd), shellCwd, promptFile: input.file, resumeId, resumeLast,
	};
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

function shellCommand(words: Token[], start: number, executable: string): string | null {
	const shell = executable.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, "");
	let i = start + 1;
	if (shell === "bash" || shell === "sh") {
		// Only the argument after -c is code. Remaining arguments are $0, $1, ...
		while (words[i]?.text.startsWith("-")) {
			if (/^-[a-z]*c[a-z]*$/i.test(words[i++]!.text)) return words[i]?.text ?? null;
		}
		return null;
	}
	if (shell === "cmd") {
		while (/^\/(?:[dsqau]|[efv]:(?:on|off))$/i.test(words[i]?.text ?? "")) i++;
		if (words[i]?.text.toLowerCase() !== "/c") return null;
	} else if (shell === "powershell" || shell === "pwsh") {
		for (;;) {
			const option = words[i]?.text ?? "";
			if (/^-(?:nop(?:rofile)?|nol(?:ogo)?|noni(?:nteractive)?|noe(?:xit)?|sta|mta)$/i.test(option)) i++;
			else if (/^-(?:ep|ex(?:ecutionpolicy)?|w(?:indowstyle)?|of|outputformat|if|inputformat|v(?:ersion)?|configurationname)$/i.test(option)) i += 2;
			else break;
		}
		if (!/^-(?:c|command)$/i.test(words[i]?.text ?? "")) return null;
	} else return null;
	const first = words[++i];
	if (!first) return null;
	if (i === words.length - 1) return first.text;
	// An unquoted command still needs the original argument quotes.
	return words.slice(i).map(word => word.raw).join(" ");
}

function parseShell(command: string, cwd: Folder, depth: number, stdin?: Input): ExecCommand | null {
	const parts = splitCommands(command);
	const calls: ExecCall[] = [];
	let open = false;
	let repeating = false;
	let pendingLoop = false;
	const scopes: { cwd: Folder; repeating: boolean }[] = [];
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
		const inLoop = repeating || repeat || cmdLoop;
		const source = input.body || input.file || !stdin ? input : stdin;
		function nested(script: string, redirected?: Input): void {
			if (depth >= 4) return;
			const inner = parseShell(script, cwd, depth + 1, redirected);
			if (!inner) return;
			for (const call of inner.calls) calls.push(call);
			open ||= inLoop || inner.open;
		}
		// Assignment values and output commands can capture a run. Never reparse a Codex prompt.
		for (let i = 0; i < words.length; i++) {
			const word = words[i]!;
			if (!word.substitutions) continue;
			if ((i < start && /^[a-z_]\w*=/i.test(word.text)) || i === start || executable === "echo" || executable === "printf") {
				for (const script of word.substitutions) nested(script);
			}
		}
		if (executable && /(?:^|[\\/])codex(?:\.exe|\.cmd)?$/i.test(executable)) {
			const call = parseCall(words, start + 1, cwd, source);
			if (call) {
				calls.push(call);
				open ||= inLoop;
			}
		} else if (executable && !words[start]!.hereString) {
			const script = shellCommand(words, start, executable);
			if (script) nested(script, source);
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

/** Null when the command runs neither codex exec nor its alias codex e. */
export function parseExecCommand(command: string): ExecCommand | null {
	return parseShell(command.replaceAll("\r\n", "\n"), undefined, 0);
}
