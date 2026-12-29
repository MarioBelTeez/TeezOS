import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { RolloutReader, type RolloutItem } from "./rollout.ts";

function replay(name: string): RolloutItem[] {
	const reader = new RolloutReader();
	const log = readFileSync(new URL(`./__fixtures__/exec-${name}.jsonl`, import.meta.url), "utf8");
	return log.split("\n").flatMap(line => reader.push(line));
}

const at = 1234;
const line = (type: string, payload: unknown, ms = at) => JSON.stringify({ type, timestamp: new Date(ms).toISOString(), payload });
const event = (type: string, data = {}) => line("event_msg", { type, ...data });
const item = (value: unknown, ms = at) => line("event_msg", { type: "item_completed", item: value }, ms);
const call = (input: string, id = "c") => line("response_item", { type: "custom_tool_call", name: "exec", call_id: id, input });
const output = (id = "c") => line("response_item", { type: "custom_tool_call_output", call_id: id, output: [] });
const bash = (command: string, id = expect.any(String)) => ({ type: "step", at, step: { type: "tool-start", id, name: "Bash", input: { command } } });
const end = (id: string, isError: boolean, ms = at) => ({ type: "step", at: ms, step: { type: "tool-end", id, isError } });

function startId(value: RolloutItem | undefined): string {
	if (value?.type !== "step" || value.step.type !== "tool-start") throw new Error("Expected a tool start");
	return value.step.id;
}

describe("RolloutReader", () => {
	test("reports the failed run with the line's millisecond timestamps, model, prompt and error", () => {
		expect(replay("failed")).toEqual([
			{ type: "meta", at: 1798420392719, id: "01a2ba35-6854-7911-97bb-9d7c27bdbe4d", cwd: "C:\\work\\work", exec: true },
			{ type: "started", at: 1798420392720 },
			{ type: "model", model: "gpt-no-such-model", effort: "low" },
			{ type: "prompt", text: "say hi" },
			{ type: "ended", at: 1798420397250, state: "failed", durationMs: 4534, error: expect.stringContaining("not supported") },
		]);
	});

	test.each([
		[{ source: "exec" }, true], [{ originator: "codex_exec" }, true], [{ source: "cli" }, false],
	] as const)("recognizes exec metadata from %j", (source, exec) => {
		expect(new RolloutReader().push(line("session_meta", { id: "s", cwd: "/work", ...source }))).toEqual([
			{ type: "meta", id: "s", cwd: "/work", at, exec },
		]);
	});

	test("a killed run leaves a live command and has no invented end", () => {
		const items = replay("killed");
		expect(items.some(i => i.type === "ended")).toBe(false);
		expect(items.at(-1)).toEqual({ ...bash("Start-Sleep -Seconds 50"), at: 1798420400185 });
	});

	test("reads both turns of a resumed session and says each answer once", () => {
		const items = replay("resumed");
		expect(items.map(i => i.type)).toEqual(["meta", "started", "model", "prompt", "step", "ended", "started", "model", "prompt", "step", "ended"]);
		expect(items.slice(4)).toMatchObject([
			{ step: { type: "says", text: "ok" } },
			{ state: "done", durationMs: 7832, error: "" },
			{ at: 1798420403278 }, { model: "gpt-6.3-astra" }, { text: "Which word? One word." },
			{ step: { type: "says", text: "plum" } },
			{ state: "done", durationMs: 4800, error: "" },
		]);
	});

	test("one mixed call starts Bash early, shows the edit, then ends Bash exactly once", () => {
		const steps = replay("edit").filter(i => i.type === "step");
		expect(steps).toEqual([
			{ type: "step", at: 1798420406204, step: { type: "says", text: expect.stringContaining("a.txt") } },
			{ ...bash("Get-Content a.txt;"), at: 1798420406807 },
			{ type: "step", at: 1798420408258, step: { type: "tool-start", id: expect.any(String), name: "Edit", input: { file_path: "C:\\work\\edit\\a.txt", diff: "hello\n" } } },
			end(startId(steps[2]), false, 1798420408258),
			end(startId(steps[1]), false, 1798420409129),
			{ type: "step", at: 1798420411943, step: { type: "says", text: "ok" } },
		]);
	});

	test.each([
		['await tools.exec_command({cmd:"echo \\"hi\\"\\nls"})', 'echo "hi"\nls'],
		['tools.exec_command({cmd:String.raw`cat a\\b`})', "cat a\\b"],
		["tools.exec_command({ cwd: '.', 'cmd': 'cat a\\\\b' })", "cat a\\b"],
		['await eval(load("cmd"))("Get-Content x")', "Get-Content x"],
		["eval(load('ps'))(`pwd\nls`)", "pwd\nls"],
		['store("helper", "async cmd => tools.exec_command({cmd})"); await eval(load("helper"))("pwd")', "pwd"],
	])("extracts just the literal in %s", (input, command) => {
		expect(new RolloutReader().push(call(input))).toEqual([bash(command)]);
	});

	test("a saved wrapper can add an encoding preamble without repeating the command", () => {
		const reader = new RolloutReader();
		expect(reader.push(call(`store("wrapped", "cmd => eval(load('ps'))(cmd)")`))).toEqual([]);
		const starts = reader.push(call('eval(load("wrapped"))("Get-Item .")', "next"));
		expect(starts).toEqual([bash("Get-Item .")]);
		const command = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Item .";
		expect(reader.push(item({ type: "CommandExecution", id: "x", command, exit_code: 1 }))).toEqual([end(startId(starts[0]), true)]);
		expect(reader.push(output("next"))).toEqual([]);
	});

	test("recognizes a command helper composed from a saved shell helper in a previous call", () => {
		const reader = new RolloutReader();
		expect(reader.push(call("store('wrapped', `cmd => (${load('ps')})(cmd)`)"))).toEqual([]);
		expect(reader.push(call("eval(load('wrapped'))('ls')", "next"))).toEqual([bash("ls")]);
	});

	test("reads commands passed to a helper that sets up PowerShell encoding", () => {
		const reader = new RolloutReader();
		reader.push(call("store('p', `cmd => (${load('cmd')})('[Console]::OutputEncoding = $enc; ' + cmd)`)"));
		expect(reader.push(call("eval(load('p'))('pwd')", "next"))).toEqual([bash("pwd")]);
	});

	test("never treats a saved patch helper as a command even when it reuses a shell alias", () => {
		const reader = new RolloutReader();
		reader.push(call(`store("p", "patch => tools.apply_patch(patch)")`));
		expect(reader.push(call('eval(load("p"))("*** Begin Patch")', "next"))).toEqual([]);
	});

	test("a command given to a helper that adds its own setup shows at its start, once", () => {
		const reader = new RolloutReader();
		reader.push(call("store('p', `async (cmd, o={}) => (${load('ps')})('Set-Location C:/x; ' + cmd)`)"));
		reader.push(call("store('vit', 'npx vitest run')", "s"));
		expect(reader.push(call("await eval(load('p'))(`git status\ngit diff`)", "a"))).toEqual([bash("git status\ngit diff", "a")]);
		expect(reader.push(item({ type: "CommandExecution", id: "i", command: "Set-Location C:/x; git status\r\ngit diff", status: "completed" }))).toEqual([end("a", false)]);
		expect(reader.push(call("await eval(load('p'))(load('vit'))", "b"))).toEqual([bash("npx vitest run", "b")]);
	});

	const exec = (command: string, code = 0) => item({ type: "CommandExecution", id: `i-${command}`, command, status: "completed", exit_code: code });

	test("a command that outlives its call ends once, with its own result", () => {
		const reader = new RolloutReader();
		expect(reader.push(call('tools.exec_command({cmd:"npm test"})', "a"))).toEqual([bash("npm test", "a")]);
		expect(reader.push(line("response_item", { type: "custom_tool_call_output", call_id: "a", output: [{ type: "input_text", text: '{"wall_time_seconds":10,"session_id":94567,"output":"..."}' }] }))).toEqual([]);
		expect(reader.push(call('tools.exec_command({cmd:"git log"})', "b"))).toEqual([bash("git log", "b")]);
		expect(reader.push(exec("npm test", 1))).toEqual([end("a", true)]);
		expect(reader.push(exec("git log"))).toEqual([end("b", false)]);
	});

	test("a command works on though another one of its call is over", () => {
		const reader = new RolloutReader();
		const started = reader.push(call('tools.exec_command({cmd:"npm test"}); tools.exec_command({cmd:"pwd"})', "a"));
		expect(started).toHaveLength(2);
		expect(reader.push(exec("pwd"))).toHaveLength(1);
		const output = [{ type: "input_text", text: '{"session_id":94567,"output":"..."}' }, { type: "input_text", text: '{"exit_code":0,"output":"C:/x"}' }];
		expect(reader.push(line("response_item", { type: "custom_tool_call_output", call_id: "a", output }))).toEqual([]);
		expect(reader.push(exec("npm test", 1))).toEqual([end("a", true)]);
	});

	test("a completion that comes after another call started is not a second step", () => {
		const reader = new RolloutReader();
		reader.push(call('tools.exec_command({cmd:"npm test"})', "a"));
		expect(reader.push(line("response_item", { type: "custom_tool_call_output", call_id: "a", output: "" }))).toEqual([end("a", false)]);
		reader.push(call('tools.exec_command({cmd:"git log"})', "b"));
		expect(reader.push(exec("npm test"))).toEqual([]);
	});

	test("a command never ends another that only starts the same", () => {
		const reader = new RolloutReader();
		reader.push(call('tools.exec_command({cmd:"git status"}); tools.exec_command({cmd: x})', "a"));
		expect(reader.push(exec("git status --short", 1))).toEqual([bash("git status --short", "i-git status --short"), end("i-git status --short", true)]);
		expect(reader.push(exec("git status"))).toEqual([end("a", false)]);
	});

	test("a template with parts to fill in waits for the real command", () => {
		const reader = new RolloutReader();
		expect(reader.push(call("tools.exec_command({cmd: `Get-Content -LiteralPath ${file}`})", "a"))).toEqual([]);
		expect(reader.push(exec("Get-Content -LiteralPath README.md"))).toHaveLength(2);
	});

	test("stored text full of spaces is read in no time", () => {
		const reader = new RolloutReader();
		const start = performance.now();
		reader.push(call(`store("text", "${" ".repeat(200_000)}{}")`));
		reader.push(call(`store("text", "async ${" ".repeat(200_000)}{}")`));
		expect(performance.now() - start).toBeLessThan(500);
	});

	test("a wrapper that builds a command from data must not show the data as a command", () => {
		const reader = new RolloutReader();
		reader.push(call("store('read', `path => (${load('ps')})('cat ' + path)`)"));
		expect(reader.push(call("eval(load('read'))('a.txt')", "next"))).toEqual([]);
		expect(reader.push(item({ type: "CommandExecution", id: "i", command: "cat a.txt", status: "completed" })))
			.toEqual([bash("cat a.txt", "i"), end("i", false)]);
	});

	test.each([
		["web_search", "WebSearch"], ["mcp__docs__find", "mcp__docs__find"],
	])("names a %s function and closes it on output", (name, shown) => {
		const reader = new RolloutReader();
		const starts = reader.push(line("response_item", { type: "function_call", call_id: "c", name, arguments: '{"query":"abc"}' }));
		expect(starts).toEqual([{ type: "step", at, step: { type: "tool-start", id: "c", name: shown, input: { query: "abc" } } }]);
		expect(reader.push(line("response_item", { type: "function_call_output", call_id: "c", output: "ok" }))).toEqual([end("c", false)]);
	});

	test("a late command completion after its output doesn't repeat the step", () => {
		const reader = new RolloutReader();
		const starts = reader.push(call('eval(load("cmd"))("ls")'));
		expect(reader.push(output())).toEqual([end(startId(starts[0]), false)]);
		expect(reader.push(item({ type: "CommandExecution", id: "i", command: "ls", status: "completed" }))).toEqual([]);
	});

	test("uses call IDs to distinguish concurrent identical commands when available", () => {
		const reader = new RolloutReader();
		const a = startId(reader.push(call('eval(load("cmd"))("ls")', "a"))[0]);
		const b = startId(reader.push(call('eval(load("cmd"))("ls")', "b"))[0]);
		expect(reader.push(item({ type: "CommandExecution", id: "b", command: "ls", exit_code: 1 }))).toEqual([end(b, true)]);
		expect(reader.push(output("a"))).toEqual([end(a, false)]);
	});

	test("recognizes nonzero exit metadata and structured custom output without a completion", () => {
		for (const [type, output] of [
			["function_call_output", JSON.stringify({ metadata: { exit_code: 1 } })],
			["custom_tool_call_output", [{ type: "input_text", text: '{"exit_code":2}' }]],
		]) {
			const reader = new RolloutReader();
			const starts = reader.push(call('eval(load("cmd"))("ls")'));
			expect(reader.push(line("response_item", { type, call_id: "c", output }))).toEqual([end(startId(starts[0]), true)]);
		}
	});

	test.each([
		"tools.exec_command({cmd: value})", 'tools.exec_command({cmd:"echo " + value})',
		"tools.exec_command({cmd:`echo ${value}`})", 'text("tools.exec_command({cmd:\'pwd\'})")',
		'// tools.exec_command({cmd:"pwd"})', 'tools.apply_patch("some patch")', 'eval(load("unknown"))("some data")',
	])("waits for the actual command when the JavaScript is ambiguous: %s", input => {
		const reader = new RolloutReader();
		expect(reader.push(call(input))).toEqual([]);
		expect(reader.push(item({ type: "CommandExecution", id: "i", command: ["sh", "-c", "pwd"], exit_code: 1, status: "completed" })))
			.toEqual([bash("pwd", "i"), end("i", true)]);
		expect(reader.push(output())).toEqual([]);
	});

	test("matches simultaneous commands by text, including repeated commands, and respects failure status", () => {
		const reader = new RolloutReader();
		const starts = reader.push(call('tools.exec_command({cmd:"ls"}); eval(load("cmd"))("pwd"); eval(load("cmd"))("ls")'));
		expect(starts).toEqual([bash("ls"), bash("pwd"), bash("ls")]);
		const ids = starts.map(startId);
		expect(new Set(ids).size).toBe(3);
		expect(reader.push(item({ type: "CommandExecution", id: "a", command: "pwd", status: "failed", exit_code: 0 }, 2000))).toEqual([end(ids[1]!, true, 2000)]);
		expect(reader.push(item({ type: "CommandExecution", id: "b", command: "ls", status: "completed", exit_code: 2 }))).toEqual([end(ids[0]!, true)]);
		expect(reader.push(output())).toEqual([end(ids[2]!, false)]);
		expect(reader.push(output())).toEqual([]);
	});

	test("an output only closes tools in its call, then an abort closes the rest before ending", () => {
		const reader = new RolloutReader();
		const a = startId(reader.push(call('eval(load("cmd"))("ls")', "a"))[0]);
		const b = startId(reader.push(call('eval(load("cmd"))("pwd")', "b"))[0]);
		expect(reader.push(output("b"))).toEqual([end(b, false)]);
		expect(reader.push(event("turn_aborted"))).toEqual([end(a, true), { type: "ended", state: "cancelled", at, durationMs: null, error: "" }]);
		expect(reader.push(output("a"))).toEqual([]);
	});

	test("task completion closes all outstanding tools and clears state for resume", () => {
		const reader = new RolloutReader();
		const starts = reader.push(call('eval(load("cmd"))("ls"); eval(load("cmd"))("pwd")'));
		expect(reader.push(event("task_complete", { duration_ms: 0 }))).toEqual([
			end(startId(starts[0]), false), end(startId(starts[1]), false), { type: "ended", state: "done", at, durationMs: 0, error: "" },
		]);
		reader.push(event("task_started"));
		expect(reader.push(item({ type: "CommandExecution", id: "i", command: "ls", status: "completed" }))).toEqual([bash("ls", "i"), end("i", false)]);
	});

	test.each([
		["shell", { command: ["bash", "-lc", "ls"] }],
		["exec_command", { cmd: "ls" }],
		["shell_command", { command: "ls" }],
	] as const)("reads plain %s arguments and closes on function output", (name, args) => {
		const reader = new RolloutReader();
		const starts = reader.push(line("response_item", { type: "function_call", call_id: "c", name, arguments: JSON.stringify(args) }));
		expect(starts).toEqual([bash("ls")]);
		expect(reader.push(line("response_item", { type: "function_call_output", call_id: "c", output: "Process exited with code 3\nOutput:" })))
			.toEqual([end(startId(starts[0]), true)]);
	});

	test("uses the app's multi-file Edit input for failed changes", () => {
		const changes = { "a.ts": { unified_diff: "-a" }, "b.ts": { content: "b" } };
		expect(new RolloutReader().push(item({ type: "FileChange", id: "e", changes, status: "declined" }))).toEqual([
			{ type: "step", at, step: { type: "tool-start", id: "e", name: "Edit", input: { file_path: "2 files", files: ["a.ts", "b.ts"], diff: "--- a.ts\n-a\n--- b.ts\nb" } } }, end("e", true),
		]);
	});

	test.each([
		[{ type: "WebSearch", query: "example" }, "WebSearch", { query: "example" }],
		[{ type: "McpToolCall", tool: "lookup", arguments: { key: "x" } }, "lookup", { key: "x" }],
		[{ type: "McpToolCall", invocation: { tool: "find", arguments: { key: "y" } } }, "find", { key: "y" }],
	] as const)("shows completed %j tools by name", (tool, name, input) => {
		expect(new RolloutReader().push(item({ ...tool, id: "i", status: "completed" }))).toEqual([
			{ type: "step", at, step: { type: "tool-start", id: "i", name, input } }, end("i", false),
		]);
	});

	test("ignores malformed, partial and unrelated records and recovers on the next line", () => {
		const reader = new RolloutReader();
		for (const bad of [
			"", "{", "null", "[]", "{}", '{"type":"event_msg"', line("session_meta", {}), line("turn_context", { model: 3 }),
			line("unknown", { type: "task_complete" }), event("unknown"), item(null), item({ type: "Reasoning" }),
			item({ type: "FileChange", id: "i", changes: null }), item({ type: "AgentMessage", content: [null] }),
			item({ type: "CommandExecution", id: "i", command: [] }), line("response_item", { type: "function_call", name: "shell", arguments: "{", call_id: "c" }),
			'{"type":"event_msg","timestamp":"bad","payload":{"type":"task_started"}}',
		]) expect(reader.push(bad)).toEqual([]);
		expect(reader.push(item({ type: "UserMessage", content: [{ text: "one" }, null, { text: "two" }] }))).toEqual([{ type: "prompt", text: "one\ntwo" }]);
	});
});
