/**
 * Codex speaks only OpenAI's newer Responses API; many servers have only the
 * older chat one (`/chat/completions`). This turns a Responses request into a
 * chat request, and the chat answer back into Responses events. Pure: the
 * connection itself is in bridge.ts.
 *
 * Some servers want things back that Codex has no place for: DeepSeek its own
 * reasoning, Gemini a signature on its tool calls. Both travel in a Responses
 * "reasoning" item, which Codex stores with the chat and returns untouched, so
 * they survive a restart of the app.
 */

type Bag = Record<string, unknown>;
type Quirks = { /** Gemini refuses a tool call whose signature got lost. */ readonly signatures?: boolean };
type ToolName = { readonly name: string; readonly namespace?: string };
type Carried = { readonly reasoning?: string; readonly calls?: Readonly<Record<string, unknown>> };

export type ChatRequest = { readonly body: Bag; /** Names as the server sees them → as Codex knows them. */ readonly tools: ReadonlyMap<string, ToolName> };

const CARRY = "teez1:";
/** Google's documented stand-in for a lost signature. A last resort: the model loses its train of thought. */
const NO_SIGNATURE = { google: { thought_signature: "skip_thought_signature_validator" } };

const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function pack(carried: Carried): string {
	return CARRY + Buffer.from(JSON.stringify(carried), "utf8").toString("base64");
}

function unpack(raw: unknown): Carried {
	if (typeof raw !== "string" || !raw.startsWith(CARRY)) return {};
	try {
		const value: unknown = JSON.parse(Buffer.from(raw.slice(CARRY.length), "base64").toString("utf8"));
		if (!isBag(value)) return {};
		return { ...(text(value["reasoning"]) ? { reasoning: text(value["reasoning"]) } : {}), ...(isBag(value["calls"]) ? { calls: value["calls"] } : {}) };
	} catch {
		return {};
	}
}

/** A tool inside a group (an MCP server's) has no group in the chat API: both names become one. */
function flatName(namespace: string, name: string): string {
	if (!namespace) return name;
	return `${namespace}${namespace.endsWith("_") ? "" : "__"}${name}`.replace(/[^\w-]/g, "_").slice(0, 64);
}

function chatTools(raw: unknown): { readonly tools: Bag[]; readonly names: Map<string, ToolName> } {
	const tools: Bag[] = [];
	const names = new Map<string, ToolName>();
	const add = (tool: unknown, namespace: string): void => {
		if (!isBag(tool) || tool["type"] !== "function" || !text(tool["name"])) return;
		const flat = flatName(namespace, text(tool["name"]));
		if (names.has(flat)) return;
		names.set(flat, { name: text(tool["name"]), ...(namespace ? { namespace } : {}) });
		tools.push({
			type: "function",
			function: { name: flat, description: text(tool["description"]), parameters: isBag(tool["parameters"]) ? tool["parameters"] : { type: "object", properties: {} } },
		});
	};
	for (const tool of list(raw)) {
		if (isBag(tool) && tool["type"] === "namespace") for (const inner of list(tool["tools"])) add(inner, text(tool["name"]));
		else add(tool, "");
	}
	return { tools, names };
}

type Content = { readonly text: string; readonly images: readonly string[] };

function readContent(raw: unknown): Content {
	if (typeof raw === "string") return { text: raw, images: [] };
	const words: string[] = [];
	const images: string[] = [];
	for (const part of list(raw)) {
		if (!isBag(part)) continue;
		if (typeof part["text"] === "string") words.push(part["text"]);
		else if (part["type"] === "input_image" && typeof part["image_url"] === "string") images.push(part["image_url"]);
	}
	return { text: words.join("\n"), images };
}

/** A Responses request as the chat API takes it. */
export function toChatRequest(request: Bag, quirks: Quirks = {}): ChatRequest {
	const { tools, names } = chatTools(request["tools"]);
	const input = typeof request["input"] === "string" ? [{ type: "message", role: "user", content: request["input"] } as Bag] : list(request["input"]).filter(isBag);
	const extras = new Map<string, unknown>();
	for (const item of input) {
		if (item["type"] === "reasoning") for (const [id, extra] of Object.entries(unpack(item["encrypted_content"]).calls ?? {})) extras.set(id, extra);
	}

	const system: string[] = text(request["instructions"]) ? [text(request["instructions"])] : [];
	const messages: Bag[] = [];
	/** What is being gathered. The model's words, reasoning and tool calls of one go are one message in the chat API. */
	const open: { assistant: { text: string[]; reasoning: string; calls: Bag[] } | null; user: { text: string[]; images: string[] } | null } = { assistant: null, user: null };

	const flush = (): void => {
		const { assistant, user } = open;
		if (assistant && (assistant.text.length > 0 || assistant.calls.length > 0)) {
			const { calls, reasoning } = assistant;
			const first = calls[0];
			if (quirks.signatures && first && !calls.some((c) => c["extra_content"])) first["extra_content"] = NO_SIGNATURE;
			messages.push({
				role: "assistant",
				content: assistant.text.join("\n") || null,
				...(reasoning ? { reasoning_content: reasoning } : {}),
				...(calls.length > 0 ? { tool_calls: calls } : {}),
			});
		}
		if (user) {
			const words = user.text.join("\n\n");
			messages.push({
				role: "user",
				content: user.images.length > 0 ? [...(words ? [{ type: "text", text: words }] : []), ...user.images.map((url) => ({ type: "image_url", image_url: { url } }))] : words,
			});
		}
		open.assistant = null;
		open.user = null;
	};
	const saying = (): { text: string[]; reasoning: string; calls: Bag[] } => {
		if (!open.assistant) flush();
		open.assistant ??= { text: [], reasoning: "", calls: [] };
		return open.assistant;
	};
	// Side by side user messages become one: some models' templates insist on turns.
	const asked = (content: Content): void => {
		if (!open.user) flush();
		open.user ??= { text: [], images: [] };
		if (content.text) open.user.text.push(content.text);
		open.user.images.push(...content.images);
	};

	/** Pictures a tool returned: the chat API takes them only from the user, after all the tool answers. */
	let pictures: string[] = [];
	const showPictures = (): void => {
		if (pictures.length > 0) asked({ text: "(The pictures from the tool above.)", images: pictures });
		pictures = [];
	};

	for (const item of input) {
		const type = item["type"] ?? "message";
		if (type === "function_call_output") {
			flush();
			const raw = item["output"];
			const content = typeof raw === "string" || Array.isArray(raw) ? readContent(raw) : { text: JSON.stringify(raw ?? ""), images: [] };
			pictures.push(...content.images);
			messages.push({ role: "tool", tool_call_id: text(item["call_id"]), content: content.text || (content.images.length > 0 ? "(a picture, shown next)" : "(no output)") });
			continue;
		}
		showPictures();
		if (type === "reasoning") {
			const { reasoning } = unpack(item["encrypted_content"]);
			if (reasoning) saying().reasoning = reasoning;
		} else if (type === "function_call") {
			const id = text(item["call_id"]);
			const extra = extras.get(id);
			saying().calls.push({
				id,
				type: "function",
				function: { name: flatName(text(item["namespace"]), text(item["name"])), arguments: text(item["arguments"]) || "{}" },
				...(extra ? { extra_content: extra } : {}),
			});
		} else if (type === "message") {
			const content = readContent(item["content"]);
			const role = item["role"];
			if (role === "assistant") {
				if (content.text) saying().text.push(content.text);
			} else if (role !== "user" && messages.length === 0 && !open.assistant && !open.user) {
				if (content.text) system.push(content.text);
			} else asked(content);
		}
	}
	showPictures();
	flush();

	return {
		body: {
			model: request["model"],
			messages: [...(system.length > 0 ? [{ role: "system", content: system.join("\n\n") }] : []), ...messages],
			...(tools.length > 0 ? { tools } : {}),
			stream: true,
			stream_options: { include_usage: true },
		},
		tools: names,
	};
}

type Call = { id: string; name: string; args: string; extra?: unknown };

/**
 * Collects a chat answer (streamed chunks, or one whole answer) and sends the
 * Responses events Codex waits for.
 */
export class ChatAnswer {
	readonly #emit: (event: Bag) => void;
	readonly #tools: ChatRequest["tools"];
	readonly #newId: () => string;
	readonly #asked: number;
	readonly #id: string;
	readonly #messageId: string;
	#text = "";
	#reasoning = "";
	#calls: Call[] = [];
	/** The server's index for a call → its place in #calls. */
	#places = new Map<number, number>();
	#usage: Bag | null = null;
	#over = false;
	/** The model said it was done, so a connection that just closes lost nothing. */
	finished = false;

	/** `asked`: the request's size in characters, to estimate tokens for servers that do not count them. */
	constructor(emit: (event: Bag) => void, tools: ChatRequest["tools"], asked: number, newId: () => string) {
		this.#emit = emit;
		this.#tools = tools;
		this.#asked = asked;
		this.#newId = newId;
		this.#id = `resp_${newId()}`;
		this.#messageId = `msg_${newId()}`;
		emit({ type: "response.created", response: { id: this.#id } });
	}

	get over(): boolean {
		return this.#over;
	}

	/** Nothing at all from the model yet. */
	get empty(): boolean {
		return !this.#text && !this.#reasoning && this.#calls.length === 0;
	}

	chunk(raw: unknown): void {
		if (this.#over || !isBag(raw)) return;
		if (raw["error"]) {
			this.fail(errorText(raw) || "The server stopped with an error.");
			return;
		}
		if (isBag(raw["usage"])) this.#usage = raw["usage"];
		const choice = list(raw["choices"])[0];
		if (!isBag(choice)) return;
		const said = isBag(choice["delta"]) ? choice["delta"] : isBag(choice["message"]) ? choice["message"] : {};
		this.#reasoning += text(said["reasoning_content"]);
		// Mistral's thinking models send a list of parts; only the text ones are the answer.
		this.#say(typeof said["content"] === "string" ? said["content"] : list(said["content"]).map((p) => (isBag(p) && p["type"] === "text" ? text(p["text"]) : "")).join(""));
		this.#say(text(said["refusal"]));
		list(said["tool_calls"]).forEach((call, at) => this.#call(call, at));
		if (choice["finish_reason"]) this.finished = true;
	}

	#say(words: string): void {
		if (!words) return;
		if (!this.#text) this.#emit({ type: "response.output_item.added", output_index: 0, item: { type: "message", role: "assistant", id: this.#messageId, content: [] } });
		this.#text += words;
		this.#emit({ type: "response.output_text.delta", item_id: this.#messageId, output_index: 0, content_index: 0, delta: words });
	}

	#call(raw: unknown, at: number): void {
		if (!isBag(raw)) return;
		const fn = isBag(raw["function"]) ? raw["function"] : {};
		const index = typeof raw["index"] === "number" ? raw["index"] : at;
		const id = text(raw["id"]);
		const known = this.#places.get(index);
		let call = known === undefined ? undefined : this.#calls[known];
		// Some servers number every call 0: a new id with a name is a new call.
		if (!call || (id && call.id && id !== call.id && text(fn["name"]))) {
			call = { id: "", name: "", args: "" };
			this.#places.set(index, this.#calls.push(call) - 1);
		}
		if (id && !call.id) call.id = id;
		if (!call.name) call.name = text(fn["name"]);
		call.args += isBag(fn["arguments"]) ? JSON.stringify(fn["arguments"]) : text(fn["arguments"]);
		if (raw["extra_content"]) call.extra = raw["extra_content"];
	}

	/** The answer is complete: hands Codex the whole message, the tool calls and the token count. */
	end(): void {
		if (this.#over) return;
		this.#over = true;
		if (this.#text) this.#done({ type: "message", role: "assistant", id: this.#messageId, content: [{ type: "output_text", text: this.#text }] });
		const calls = this.#calls.filter((c) => c.name);
		const seen = new Set<string>();
		for (const call of calls) {
			if (!call.id || seen.has(call.id)) call.id = `call_${this.#newId()}`;
			seen.add(call.id);
		}
		const extras = Object.fromEntries(calls.flatMap((c) => (c.extra ? [[c.id, c.extra]] : [])));
		const signed = Object.keys(extras).length > 0;
		if (this.#reasoning || signed) {
			const carried: Carried = { ...(this.#reasoning ? { reasoning: this.#reasoning } : {}), ...(signed ? { calls: extras } : {}) };
			this.#done({ type: "reasoning", id: `rs_${this.#newId()}`, summary: [], encrypted_content: pack(carried) });
		}
		for (const call of calls) {
			const { name, namespace } = this.#tools.get(call.name) ?? { name: call.name };
			this.#done({ type: "function_call", id: `fc_${this.#newId()}`, call_id: call.id, name, ...(namespace ? { namespace } : {}), arguments: call.args || "{}" });
		}
		this.#emit({ type: "response.completed", response: { id: this.#id, usage: this.#tokens() } });
	}

	fail(message: string): void {
		if (this.#over) return;
		this.#over = true;
		this.#emit({ type: "response.failed", response: { id: this.#id, error: { code: "server_error", message } } });
	}

	#done(item: Bag): void {
		this.#emit({ type: "response.output_item.done", output_index: 0, item });
	}

	/** Without a count Codex would never shorten a long chat, so a missing one is estimated. */
	#tokens(): Bag {
		const u = this.#usage ?? {};
		const said = this.#text.length + this.#reasoning.length + this.#calls.reduce((sum, c) => sum + c.name.length + c.args.length, 0);
		const input = count(u["prompt_tokens"]) || Math.ceil(this.#asked / 4);
		const output = count(u["completion_tokens"]) || Math.ceil(said / 4);
		const detail = (key: string, name: string): number => (isBag(u[key]) ? count(u[key][name]) : 0);
		return {
			input_tokens: input,
			input_tokens_details: { cached_tokens: detail("prompt_tokens_details", "cached_tokens") },
			output_tokens: output,
			output_tokens_details: { reasoning_tokens: detail("completion_tokens_details", "reasoning_tokens") },
			total_tokens: input + output,
		};
	}
}

/** The message inside a server's error answer, whatever its shape; "" when there is none. */
export function errorText(raw: unknown): string {
	// Gemini wraps its error in a list.
	const body = Array.isArray(raw) ? raw[0] : raw;
	if (!isBag(body)) return "";
	const error = body["error"];
	const message = isBag(error) ? text(error["message"]) : text(error) || text(body["message"]) || text(body["detail"]);
	return (message || (isBag(error) || body["detail"] ? JSON.stringify(error ?? body["detail"]) : "")).slice(0, 1000);
}
