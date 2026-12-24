import { describe, expect, test } from "vitest";
import { ChatAnswer, errorText, toChatRequest, type ChatRequest } from "./chat-api.ts";

type Bag = Record<string, unknown>;
const say = (role: string, words: string): Bag => ({ type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text: words }] });
const call = (id: string, name = "exec_command", args = "{}"): Bag => ({ type: "function_call", call_id: id, name, arguments: args });
const output = (id: string, value: unknown): Bag => ({ type: "function_call_output", call_id: id, output: value });
const messages = (input: Bag[], quirks = {}): Bag[] => toChatRequest({ model: "m", input }, quirks).body["messages"] as Bag[];

/** Feeds chunks to an answer and returns what Codex would get. */
function answer(chunks: unknown[], tools: ChatRequest["tools"] = new Map()): { events: Bag[]; items: Bag[]; usage: Bag } {
	const events: Bag[] = [];
	let n = 0;
	const a = new ChatAnswer((e) => events.push(e), tools, 400, () => String((n += 1)));
	for (const c of chunks) a.chunk(c);
	a.end();
	const last = events.at(-1)?.["response"] as Bag;
	return { events, items: events.filter((e) => e["type"] === "response.output_item.done").map((e) => e["item"] as Bag), usage: (last["usage"] ?? {}) as Bag };
}
const delta = (d: Bag, finish: string | null = null): Bag => ({ choices: [{ delta: d, finish_reason: finish }] });

describe("toChatRequest", () => {
	test("instructions first, later app notes and neighbouring user messages as one user turn", () => {
		expect(messages([say("developer", "rules"), say("developer", "more"), say("user", "env"), say("user", "hello"), say("assistant", "hi"), say("developer", "mode changed"), say("user", "go")])).toEqual([
			{ role: "system", content: "rules\n\nmore" },
			{ role: "user", content: "env\n\nhello" },
			{ role: "assistant", content: "hi" },
			{ role: "user", content: "mode changed\n\ngo" },
		]);
	});

	test("words and parallel tool calls are one assistant message, followed by the answers", () => {
		expect(messages([say("user", "x"), say("assistant", "looking"), call("a"), call("b"), output("a", "1"), output("b", ""), say("user", "ok")])).toEqual([
			{ role: "user", content: "x" },
			{
				role: "assistant",
				content: "looking",
				tool_calls: [
					{ id: "a", type: "function", function: { name: "exec_command", arguments: "{}" } },
					{ id: "b", type: "function", function: { name: "exec_command", arguments: "{}" } },
				],
			},
			{ role: "tool", tool_call_id: "a", content: "1" },
			{ role: "tool", tool_call_id: "b", content: "(no output)" },
			{ role: "user", content: "ok" },
		]);
	});

	test("a picture from a tool comes after every tool answer, from the user", () => {
		const image = [{ type: "input_image", image_url: "data:image/png;base64,AA" }];
		const got = messages([call("a", "view_image"), call("b"), output("a", image), output("b", "done")]);
		expect(got.map((m) => m["role"])).toEqual(["assistant", "tool", "tool", "user"]);
		expect(got[3]?.["content"]).toContainEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AA" } });
	});

	test("only plain tools are offered, and grouped ones get one name and back", () => {
		const { body, tools } = toChatRequest({
			model: "m",
			input: "hi",
			store: false,
			include: ["reasoning.encrypted_content"],
			tools: [
				{ type: "function", name: "exec_command", description: "d", strict: false, parameters: { type: "object", properties: { cmd: { type: "string" } } } },
				{ type: "namespace", name: "mcp__docs", tools: [{ type: "function", name: "search", parameters: { type: "object" } }] },
				{ type: "web_search" },
			],
		});
		expect(Object.keys(body).sort()).toEqual(["messages", "model", "stream", "stream_options", "tools"]);
		expect((body["tools"] as { function: { name: string } }[]).map((t) => t.function.name)).toEqual(["exec_command", "mcp__docs__search"]);
		const { items } = answer([delta({ tool_calls: [{ index: 0, id: "c", function: { name: "mcp__docs__search", arguments: "{}" } }] })], tools);
		expect(items[0]).toMatchObject({ name: "search", namespace: "mcp__docs" });
		expect(messages([{ ...call("c", "search"), namespace: "mcp__docs" }])[0]).toMatchObject({ tool_calls: [{ function: { name: "mcp__docs__search" } }] });
	});
});

describe("ChatAnswer", () => {
	test("streams the words, then hands over the whole message and the count", () => {
		const { events, items, usage } = answer([delta({ role: "assistant", content: "" }), delta({ content: "Hel" }), delta({ content: "lo" }, "stop"), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 4 } } }]);
		expect(events.map((e) => e["type"])).toEqual(["response.created", "response.output_item.added", "response.output_text.delta", "response.output_text.delta", "response.output_item.done", "response.completed"]);
		expect(items[0]).toMatchObject({ content: [{ type: "output_text", text: "Hello" }] });
		expect(usage).toMatchObject({ input_tokens: 9, input_tokens_details: { cached_tokens: 4 }, output_tokens: 2, total_tokens: 11 });
	});

	test("estimates tokens for a server that does not count, so long chats still get shortened", () => {
		expect(answer([delta({ content: "12345678" }, "stop")]).usage).toMatchObject({ input_tokens: 100, output_tokens: 2 });
	});

	test("puts split tool calls together", () => {
		const { items } = answer([
			delta({ tool_calls: [{ index: 0, id: "a", function: { name: "f", arguments: '{"x"' } }] }),
			delta({ tool_calls: [{ index: 1, id: "b", function: { name: "g", arguments: "" } }] }),
			delta({ tool_calls: [{ index: 0, function: { arguments: ":1}" } }] }, "tool_calls"),
		]);
		expect(items).toMatchObject([
			{ type: "function_call", call_id: "a", name: "f", arguments: '{"x":1}' },
			{ call_id: "b", name: "g", arguments: "{}" },
		]);
	});

	test("copes with servers that number every call 0, leave out ids or send arguments as an object", () => {
		const zero = answer([delta({ tool_calls: [{ index: 0, id: "a", function: { name: "f", arguments: "{}" } }] }), delta({ tool_calls: [{ index: 0, id: "b", function: { name: "f", arguments: "{}" } }] })]);
		expect(zero.items.map((i) => i["call_id"])).toEqual(["a", "b"]);
		const bare = answer([delta({ tool_calls: [{ function: { name: "f", arguments: { x: 1 } } }, { function: { name: "g" } }] })]);
		expect(bare.items).toMatchObject([{ name: "f", arguments: '{"x":1}' }, { name: "g", arguments: "{}" }]);
		expect(new Set(bare.items.map((i) => i["call_id"])).size).toBe(2);
		expect(bare.items.every((i) => i["call_id"])).toBe(true);
	});

	test("a whole answer and Mistral's list of parts read the same", () => {
		expect(answer([{ choices: [{ message: { content: "hi" }, finish_reason: "stop" }] }]).items[0]).toMatchObject({ content: [{ text: "hi" }] });
		expect(answer([delta({ content: [{ type: "thinking", thinking: [] }, { type: "text", text: "hi" }] })]).items[0]).toMatchObject({ content: [{ text: "hi" }] });
	});

	test("an error in the middle ends the answer as failed", () => {
		const { events } = answer([delta({ content: "a" }), { error: { message: "out of memory" } }, delta({ content: "b" })]);
		expect(events.at(-1)).toMatchObject({ type: "response.failed", response: { error: { message: "out of memory" } } });
	});
});

describe("what a server wants back", () => {
	const signed = { google: { thought_signature: "sig-1" } };

	test("DeepSeek's reasoning and Gemini's signature return with the next request", () => {
		const { items } = answer([delta({ reasoning_content: "let me " }), delta({ reasoning_content: "see", tool_calls: [{ index: 0, id: "a", extra_content: signed, function: { name: "f", arguments: "{}" } }] })]);
		expect(items.map((i) => i["type"])).toEqual(["reasoning", "function_call"]);
		const [first] = messages([...items, output("a", "1")], { signatures: true });
		expect(first).toMatchObject({ role: "assistant", content: null, reasoning_content: "let me see", tool_calls: [{ id: "a", extra_content: signed }] });
	});

	test("reasoning stays with its own message, also when it arrives after the words", () => {
		const turn = (words: string, why: string): Bag[] => answer([delta({ reasoning_content: why }), delta({ content: words }, "stop")]).items;
		expect(messages([say("user", "1"), ...turn("one", "r1"), say("user", "2"), ...turn("two", "r2")]).filter((m) => m["role"] === "assistant")).toEqual([
			{ role: "assistant", content: "one", reasoning_content: "r1" },
			{ role: "assistant", content: "two", reasoning_content: "r2" },
		]);
	});

	test("a lost signature is replaced for Gemini only, and only when none is there", () => {
		const first = (input: Bag[], signatures: boolean): unknown => (messages(input, { signatures })[0]?.["tool_calls"] as Bag[]).map((c) => c["extra_content"]);
		expect(first([call("a"), call("b")], true)).toEqual([{ google: { thought_signature: "skip_thought_signature_validator" } }, undefined]);
		expect(first([call("a")], false)).toEqual([undefined]);
	});

	test("another provider's reasoning item is ignored", () => {
		expect(messages([{ type: "reasoning", encrypted_content: "gAAAA" }, { type: "reasoning", encrypted_content: "teez1:%%%" }, say("assistant", "hi")])).toEqual([{ role: "assistant", content: "hi" }]);
	});
});

test("errorText reads the shapes servers use", () => {
	expect(errorText({ error: { message: "a" } })).toBe("a");
	expect(errorText([{ error: { message: "b" } }])).toBe("b");
	expect(errorText({ error: "c" })).toBe("c");
	expect(errorText({ detail: [{ msg: "d" }] })).toContain("d");
	expect(errorText(null)).toBe("");
});
