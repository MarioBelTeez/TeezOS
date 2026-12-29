import type { AgentRunStep, TaskEnd } from "../claude/events.ts";
import { fileChangeInput } from "./events.ts";

export type RolloutItem =
	| { readonly type: "meta"; readonly id: string; readonly cwd: string; readonly at: number; readonly exec: boolean }
	/** The session is a code review (`codex exec review`). */
	| { readonly type: "review" }
	| { readonly type: "started"; readonly at: number }
	| { readonly type: "model"; readonly model: string; readonly effort: string }
	| { readonly type: "prompt"; readonly text: string }
	| { readonly type: "step"; readonly at: number; readonly step: AgentRunStep }
	| { readonly type: "ended"; readonly at: number; readonly state: TaskEnd; readonly durationMs: number | null; readonly error: string };

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => typeof v === "string" ? v : "";
const step = (at: number, step: AgentRunStep): RolloutItem => ({ type: "step", at, step });
const finish = (at: number, id: string, isError: boolean) => step(at, { type: "tool-end", id, isError });

function commandText(value: unknown): string {
	if (!Array.isArray(value)) return str(value);
	if (!value.every(part => typeof part === "string")) return "";
	// Shell wrappers supply the executable and switches before the actual command.
	return /^(-[a-z]*c|-command|\/c)$/i.test(str(value.at(-2))) ? str(value.at(-1)) : value.join(" ");
}

// Only read complete string literals. Never evaluate JavaScript from a log.
function literal(token = ""): string {
	if (token.startsWith("String.raw`") && !token.includes("${")) return token.slice(11, -1);
	const quote = token[0];
	if (quote !== '"' && quote !== "'" && quote !== "`") return "";
	if (quote === "`" && token.includes("${")) return "";
	const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "", "\r\n": "" };
	return token.slice(1, -1).replace(/\\(u[\da-f]{4}|x[\da-f]{2}|\r\n|[\s\S])/gi, (_, code: string) =>
		code.length > 2 ? String.fromCharCode(parseInt(code.slice(1), 16)) : escapes[code] ?? code);
}

/** What the run stored for later calls: helpers that run a command, and short texts such as a command itself. */
type Stored = { readonly helpers: Set<string>; readonly texts: Map<string, string> };
/** Longer stored text is data, not a command. */
const MAX_TEXT = 2000;
const MAX_STORED = 50;
const MAX_RECENT = 20;

/** True for a stored function that runs commands, itself or through another helper. */
function runsCommands(body: string, helpers: ReadonlySet<string>): boolean {
	// Its first argument has to be the command: a path or a name it builds one from is not.
	const parameter = /^(?:async\b)?\W{0,20}(\w+)/.exec(body.slice(0, 200).trimStart())?.[1] ?? "";
	if (!/^(?:c|s|cmd|command|script|code)$/i.test(parameter)) return false;
	if (body.includes("tools.exec_command")) return true;
	return [...body.matchAll(/load\(\\?["'`](\w*)\\?["'`]\)/g)].some((load) => helpers.has(load[1]!));
}

function commands(input: string, { helpers, texts }: Stored): string[] {
	// Keep comments and quoted text opaque, including patches that mention tool calls.
	const tokens = input.match(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|(?:String\.raw)?`(?:\\[\s\S]|[^`\\])*`|[\w$]+|\S/g)
		?.filter(t => !t.startsWith("//") && !t.startsWith("/*")) ?? [];
	const found: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t === "store" && tokens[i + 1] === "(" && tokens[i + 3] === ",") {
			const key = literal(tokens[i + 2]);
			const value = tokens[i + 4] ?? "";
			// A helper may interpolate another helper's source into its definition.
			const body = value.startsWith("`") ? value.slice(1, -1) : literal(value);
			helpers.delete(key);
			texts.delete(key);
			if (runsCommands(body, helpers)) helpers.add(key);
			else if (body && body.length <= MAX_TEXT && !body.includes("tools.")) texts.set(key, body);
			for (const kept of [helpers, texts]) if (kept.size > MAX_STORED) kept.delete(kept.keys().next().value as string);
		}
		if (t === "eval" && tokens.slice(i + 1, i + 4).join("") === "(load(" && tokens.slice(i + 5, i + 8).join("") === "))(") {
			if (!helpers.has(literal(tokens[i + 4]))) continue;
			const stored = tokens[i + 8] === "load" && tokens[i + 9] === "(";
			const cmd = stored ? texts.get(literal(tokens[i + 10])) : literal(tokens[i + 8]);
			if (cmd && [")", ","].includes(tokens[i + (stored ? 12 : 9)]!)) found.push(cmd);
		}
		if (t !== "tools" || tokens.slice(i + 1, i + 5).join("") !== ".exec_command({") continue;
		for (let j = i + 5; j < tokens.length; j++) {
			const key = tokens[j]!;
			if (["{", "}", "(", ")", "["].includes(key)) break;
			if ((key !== "cmd" && literal(key) !== "cmd") || tokens[j + 1] !== ":") continue;
			const cmd = literal(tokens[j + 2]);
			if (cmd && ["}", ","].includes(tokens[j + 3]!)) found.push(cmd);
			break;
		}
	}
	return found;
}

function failed(item: Bag): boolean {
	const status = str(item["status"]);
	return (!!status && status !== "completed" && status !== "success") || (typeof item["exit_code"] === "number" && item["exit_code"] !== 0);
}

function outputFailed(output: unknown): boolean {
	if (Array.isArray(output)) return output.some(part => isBag(part) && outputFailed(part["text"]));
	const text = str(output);
	if (/^(?:Process exited with code|Exit code:)\s*-?[1-9]\d*\b/im.test(text)) return true;
	if (!text.startsWith("{")) return false;
	try {
		const data: unknown = JSON.parse(text);
		return isBag(data) && (failed(data) || (isBag(data["metadata"]) && failed(data["metadata"])));
	} catch {
		return false;
	}
}

type OpenTool = { id: string; name: string; command: string };

function matches(tool: OpenTool, name: string, command: string): boolean {
	if (tool.name !== name) return false;
	if (command === tool.command) return true;
	if (name !== "Bash") return false;
	// A helper puts its own setup before what it was given.
	const given = tool.command.replace(/\s+/g, " ").trim();
	return given.length > 0 && command.replace(/\s+/g, " ").trim().endsWith(given);
}

/** An output that says its command still runs: its end comes with a later line. */
function stillRuns(output: unknown): boolean {
	// One call can run several commands, each with a part of its own in the output.
	if (Array.isArray(output)) return output.some((part) => isBag(part) && stillRuns(part["text"]));
	const said = str(output);
	return /\bsession_id"?\s*:\s*\d/.test(said) && !/\bexit_code"?\s*:\s*-?\d/.test(said);
}

/** One reader per rollout. */
export class RolloutReader {
	readonly #calls = new Map<string, OpenTool[]>();
	readonly #stored: Stored = { helpers: new Set(["cmd", "ps", "p", "sh", "shell", "run", "exec"]), texts: new Map() };
	/** Tools closed by their call's output. Their own completion can still follow, and is not a new step. */
	#recent: OpenTool[] = [];

	push(line: string): RolloutItem[] {
		try {
			const entry: unknown = JSON.parse(line);
			if (!isBag(entry) || !isBag(entry["payload"])) return [];
			const payload = entry["payload"];
			const at = Date.parse(str(entry["timestamp"]));
			if (!Number.isFinite(at)) return [];
			switch (entry["type"]) {
				case "session_meta": {
					const id = str(payload["id"]);
					const cwd = str(payload["cwd"]);
					// A session Codex opened for a helper of its own names its parent there.
				const exec = !isBag(payload["source"]) && (payload["source"] === "exec" || payload["originator"] === "codex_exec");
					return id && cwd ? [{ type: "meta", id, cwd, exec, at }] : [];
				}
				case "turn_context": {
					const model = str(payload["model"]);
					return model ? [{ type: "model", model, effort: str(payload["effort"]) }] : [];
				}
				case "response_item":
					return this.#response(payload, at);
				case "event_msg":
					return this.#event(payload, at);
			}
		} catch {
			// Partial lines and malformed function arguments are not steps.
		}
		return [];
	}

	#event(payload: Bag, at: number): RolloutItem[] {
		switch (payload["type"]) {
			case "task_started":
				this.#recent = [];
				return [{ type: "started", at }];
			case "item_completed":
				return isBag(payload["item"]) ? this.#completed(payload["item"], at) : [];
			case "turn_aborted":
			case "task_complete": {
				const error = payload["error"];
				const state = payload["type"] === "turn_aborted" ? "cancelled" : error != null ? "failed" : "done";
				const duration = payload["duration_ms"];
				const durationMs = typeof duration === "number" && Number.isFinite(duration) && duration >= 0 ? duration : null;
				const items: RolloutItem[] = [];
				for (const id of this.#calls.keys()) items.push(...this.#close(id, at, state !== "done"));
				this.#recent = [];
				this.#stored.texts.clear();
				items.push({ type: "ended", at, state, durationMs, error: isBag(error) ? str(error["message"]) : str(error) });
				return items;
			}
			default:
				return [];
		}
	}

	#close(callId: string, at: number, isError: boolean): RolloutItem[] {
		const open = this.#calls.get(callId);
		if (!open) return [];
		this.#calls.delete(callId);
		return open.map(tool => finish(at, tool.id, isError));
	}

	#response(payload: Bag, at: number): RolloutItem[] {
		const id = str(payload["call_id"]);
		if (!id) return [];
		const name = str(payload["name"]);
		const type = payload["type"];
		if (type === "custom_tool_call_output" || type === "function_call_output") {
			const open = this.#calls.get(id);
			if (!open) return [];
			if (open.some((tool) => tool.name === "Bash") && stillRuns(payload["output"])) return [];
			this.#recent = [...this.#recent, ...open].slice(-MAX_RECENT);
			return this.#close(id, at, failed(payload) || outputFailed(payload["output"]));
		}
		if (type !== "custom_tool_call" && type !== "function_call") return [];
		const tools: { name: string; input: Bag }[] = [];
		if (type === "custom_tool_call" && name === "exec") {
			for (const command of commands(str(payload["input"]), this.#stored)) tools.push({ name: "Bash", input: { command } });
		} else if (type === "function_call") {
			const args: unknown = JSON.parse(str(payload["arguments"]));
			if (!isBag(args)) return [];
			if (["shell", "exec_command", "shell_command"].includes(name)) {
				const command = commandText(args["cmd"] ?? args["command"]);
				if (command) tools.push({ name: "Bash", input: { command } });
			} else if (name.startsWith("mcp__") || name === "web_search") {
				tools.push({ name: name === "web_search" ? "WebSearch" : name, input: args });
			}
		}
		if (!tools.length || this.#calls.has(id)) return [];
		const open = tools.map(({ name, input }, index) => ({ id: index ? id + ":" + index : id, name, command: str(input["command"]) }));
		this.#calls.set(id, open);
		return tools.map(({ name, input }, index) => step(at, { type: "tool-start", id: open[index]!.id, name, input }));
	}

	#completed(item: Bag, at: number): RolloutItem[] {
		const type = item["type"];
		if (type === "EnteredReviewMode") return [{ type: "review" }];
		if (type === "UserMessage" || type === "AgentMessage") {
			const content = item["content"];
			if (!Array.isArray(content)) return [];
			const text = content.filter(isBag).map(part => str(part["text"])).filter(Boolean).join("\n");
			if (!text) return [];
			return type === "UserMessage" ? [{ type: "prompt", text }] : [step(at, { type: "says", text })];
		}
		const id = str(item["id"]);
		if (!id) return [];
		let name: string;
		let input: Bag;
		switch (type) {
			case "CommandExecution": {
				const command = commandText(item["command"]);
				if (!command) return [];
				name = "Bash";
				input = { command };
				break;
			}
			case "FileChange": {
				const changes = item["changes"];
				const edit = fileChangeInput(isBag(changes) ? Object.entries(changes).map(([path, c]) =>
					({ path, diff: isBag(c) ? str(c["unified_diff"]) || str(c["content"]) : "" })) : changes);
				if (!edit) return [];
				name = "Edit";
				input = edit;
				break;
			}
			case "WebSearch":
				name = "WebSearch";
				input = { query: str(item["query"]) };
				break;
			case "McpToolCall": {
				const invocation = isBag(item["invocation"]) ? item["invocation"] : item;
				name = str(invocation["tool"]) || str(invocation["name"]);
				if (!name) return [];
				input = isBag(invocation["arguments"]) ? invocation["arguments"] : {};
				break;
			}
			default:
				return [];
		}
		// Nested commands have different item and call IDs, and may finish out of order.
		const command = str(input["command"]);
		const known = str(item["call_id"]) || id;
		const direct = this.#calls.get(known);
		const candidates = direct ? [[known, direct] as const] : [...this.#calls];
		const exact = candidates.some(([, tools]) => tools.some(tool => tool.name === name && tool.command === command));
		for (const [callId, tools] of candidates) {
			const index = tools.findIndex(tool => exact ? tool.name === name && tool.command === command : matches(tool, name, command));
			if (index < 0) continue;
			const tool = tools.splice(index, 1)[0]!;
			if (!tools.length) this.#calls.delete(callId);
			return [finish(at, tool.id, failed(item))];
		}
		const late = this.#recent.findIndex(tool => matches(tool, name, command));
		if (late >= 0) {
			this.#recent.splice(late, 1);
			return [];
		}
		return [step(at, { type: "tool-start", id, name, input }), finish(at, id, failed(item))];
	}
}
