import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { encodeProjectDir } from "./history.ts";
import { buildFtsQuery, formatRecallResults, SessionSearchIndex, type SessionSearchHit, type SessionSearchOptions } from "./search.ts";

const CLAUDE_A = "11111111-1111-4111-8111-111111111111";
const CLAUDE_B = "22222222-2222-4222-8222-222222222222";
const CLAUDE_C = "33333333-3333-4333-8333-333333333333";
const AGY = "44444444-4444-4444-8444-444444444444";
const CODEX = "55555555-5555-4555-8555-555555555555";

const jsonl = (lines: readonly unknown[]): string => lines.map((line) => JSON.stringify(line)).join("\n");
const user = (text: string): unknown => ({ type: "user", message: { role: "user", content: text } });
const assistant = (...content: unknown[]): unknown => ({ type: "assistant", message: { id: "m", role: "assistant", content } });
const said = (text: string): unknown => assistant({ type: "text", text });
const summary = (text: string): unknown => ({ type: "summary", summary: text });

describe("buildFtsQuery", () => {
	test("turns words into quoted prefix matches", () => {
		expect(buildFtsQuery("fix  the-bug")).toBe('"fix"* "the"* "bug"*');
	});

	test("keeps accented letters, numbers and underscores", () => {
		expect(buildFtsQuery("créé v2 session_meta")).toBe('"créé"* "v2"* "session_meta"*');
	});

	test("quotes FTS keywords so they are ordinary words", () => {
		expect(buildFtsQuery("NOT near(a) OR b AND")).toBe('"NOT"* "near"* "a"* "OR"* "b"* "AND"*');
	});

	test("returns null when nothing is searchable", () => {
		expect(buildFtsQuery("")).toBeNull();
		expect(buildFtsQuery("  \"'*:^()-/\\.?[]{}+~!@#$%&=|<> ___ ")).toBeNull();
	});

	test("caps the query at 12 tokens", () => {
		const raw = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
		expect(buildFtsQuery(raw)?.split(" ")).toHaveLength(12);
	});
});

describe("SessionSearchIndex", () => {
	let base: string;
	let cwd: string;
	let roots: SessionSearchOptions["roots"];
	let index: SessionSearchIndex;

	const claudeFile = (id: string, folder: string = cwd): string => join(roots.claude, encodeProjectDir(folder), `${id}.jsonl`);

	function writeClaude(id: string, lines: readonly unknown[], options: { folder?: string; time?: string } = {}): void {
		const folder = options.folder ?? cwd;
		mkdirSync(join(roots.claude, encodeProjectDir(folder)), { recursive: true });
		const file = claudeFile(id, folder);
		writeFileSync(file, jsonl(lines));
		const time = new Date(options.time ?? "2026-11-01T10:00:00Z");
		utimesSync(file, time, time);
	}

	function writeAgy(): void {
		const logs = join(roots.agy, "brain", AGY, ".system_generated", "logs");
		mkdirSync(logs, { recursive: true });
		writeFileSync(
			join(logs, "transcript.jsonl"),
			jsonl([
				{ step_index: 0, type: "USER_INPUT", content: "<USER_REQUEST>\nplan the walrus release\n</USER_REQUEST>" },
				{ step_index: 1, type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command", args: { CommandLine: "npm run zeppelin" } }] },
				{ step_index: 2, type: "GENERIC", status: "DONE", content: "ok" },
				{ step_index: 3, type: "PLANNER_RESPONSE", content: "The narwhal build is ready." },
			]),
		);
		const db = new DatabaseSync(join(roots.agy, "conversation_summaries.db"));
		db.exec(
			"CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text, preview text, step_count integer, last_modified_time datetime, workspace_uris text)",
		);
		db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)").run(
			AGY,
			"Walrus planning",
			"",
			4,
			"2026-11-02T10:00:00Z",
			JSON.stringify([pathToFileURL(cwd).href]),
		);
		db.close();
	}

	function writeCodex(): void {
		const day = join(roots.codex, "2026", "11", "03");
		mkdirSync(day, { recursive: true });
		const done = (item: unknown): unknown => ({ type: "event_msg", payload: { type: "item_completed", item } });
		writeFileSync(
			join(day, `rollout-x-${CODEX}.jsonl`),
			jsonl([
				{ type: "session_meta", payload: { id: CODEX, cwd, model_provider: "openai" } },
				{ type: "turn_context", payload: { model: "m1" } },
				done({ type: "UserMessage", id: "u", content: [{ type: "text", text: "audit the pelican module" }] }),
				done({ type: "AgentMessage", id: "a", content: [{ type: "Text", text: "Found a narwhal bug." }] }),
			]),
		);
	}

	const find = (query: string, extra: Partial<SessionSearchOptions> = {}): Promise<SessionSearchHit[]> => index.search({ cwd, roots, query, ...extra });
	const ids = async (query: string, extra: Partial<SessionSearchOptions> = {}): Promise<string[]> => (await find(query, extra)).map((hit) => hit.id);

	beforeEach(() => {
		base = mkdtempSync(join(tmpdir(), "teez-search-"));
		cwd = join(base, "project");
		roots = { claude: join(base, "claude"), agy: join(base, "agy"), codex: join(base, "codex") };
		mkdirSync(roots.agy, { recursive: true });
		index = new SessionSearchIndex(":memory:");
	});

	afterEach(() => {
		index.close();
		rmSync(base, { recursive: true, force: true });
	});

	test("finds sessions of all three agents", async () => {
		writeClaude(CLAUDE_A, [user("refactor the parser"), said("The narwhal parser is done.")]);
		writeAgy();
		writeCodex();

		const hits = await find("narwhal", { modelOf: (provider, model) => `${provider}/${model}` });

		expect(hits.map((hit) => hit.agent).sort()).toEqual(["agy", "claude", "codex"]);
		const codex = hits.find((hit) => hit.agent === "codex");
		expect(codex).toMatchObject({ id: CODEX, title: "audit the pelican module", model: "openai/m1" });
		expect(codex?.snippet).toBe("audit the pelican module Found a «narwhal» bug.");
		expect(await ids("zeppelin")).toEqual([AGY]);
	});

	test("matches prefixes and requires every word", async () => {
		writeClaude(CLAUDE_A, [user("deploy the edge function")]);

		expect(await ids("depl funct")).toEqual([CLAUDE_A]);
		expect(await ids("deploy giraffe")).toEqual([]);
	});

	test("never raises a syntax error on hostile input", async () => {
		writeClaude(CLAUDE_A, [user("hello")]);
		const hostile = ['"', "'", "a*", "col:val", "^x", "(", ")", "-x", "NOT", "AND OR", "NEAR(a b, 2)", "a + b", "{title}: x", "\\", "\u0000", '""""', "_"];

		for (const query of hostile) await expect(find(query)).resolves.toBeInstanceOf(Array);
		expect(await find("?!")).toEqual([]);
	});

	test("searches tool names and inputs, capped at 300 characters, but not tool output", async () => {
		writeClaude(CLAUDE_A, [
			user("check things"),
			assistant({ type: "tool_use", id: "t1", name: "Grep", input: { path: "src\\main", pattern: `heron\nibis ${"x ".repeat(200)}toucan` } }),
			{ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "flamingo" }] } },
		]);

		expect(await ids("Grep heron")).toEqual([CLAUDE_A]);
		expect(await ids("ibis")).toEqual([CLAUDE_A]);
		expect(await ids("toucan")).toEqual([]);
		expect(await ids("flamingo")).toEqual([]);
	});

	test("keeps the newest text when a session is larger than the body cap", async () => {
		const filler = "pad ".repeat(20_000);
		writeClaude(CLAUDE_A, [user("start"), said(`oldestword ${filler}`), said(filler), said(`${filler} newestword`)]);

		expect(await ids("newestword")).toEqual([CLAUDE_A]);
		expect(await ids("oldestword")).toEqual([]);
	});

	test("hides helper and worker sessions and marks leads", async () => {
		writeClaude(CLAUDE_A, [user("otter one")]);
		writeClaude(CLAUDE_B, [user("otter two")]);
		writeClaude(CLAUDE_C, [user("otter three")]);
		const roleOf = (id: string) => (id === CLAUDE_A ? "lead" : id === CLAUDE_B ? "helper" : "worker");

		expect(await find("otter", { roleOf })).toMatchObject([{ id: CLAUDE_A, role: "lead" }]);
	});

	test("does not re-read a transcript whose time and size are unchanged, but updates its role", async () => {
		writeClaude(CLAUDE_A, [summary("Same title"), user("badger")]);
		expect(await ids("badger")).toEqual([CLAUDE_A]);

		writeClaude(CLAUDE_A, [summary("Same title"), user("beaver")]);

		expect(await find("badger", { roleOf: () => "lead" })).toMatchObject([{ id: CLAUDE_A, role: "lead" }]);
		expect(await ids("beaver")).toEqual([]);
		expect((await find("badger"))[0]).not.toHaveProperty("role");
	});

	test("updates the title of an otherwise unchanged session", async () => {
		writeClaude(CLAUDE_A, [summary("Marmot"), user("hi")]);
		await find("marmot");

		writeClaude(CLAUDE_A, [summary("Ferret"), user("hi")]);

		expect(await ids("marmot")).toEqual([]);
		expect(await find("ferret")).toMatchObject([{ id: CLAUDE_A, title: "Ferret" }]);
	});

	test("re-reads a changed transcript and forgets a deleted one", async () => {
		writeClaude(CLAUDE_A, [user("badger")]);
		await find("badger");

		writeClaude(CLAUDE_A, [user("badger"), said("then a beaver")], { time: "2026-11-05T10:00:00Z" });
		expect(await ids("beaver")).toEqual([CLAUDE_A]);

		rmSync(claudeFile(CLAUDE_A));
		expect(await ids("beaver")).toEqual([]);
		expect(await ids("beaver", { allWorkspaces: true })).toEqual([]);
	});

	test("keeps an agent's indexed sessions, and searches the others, when its listing fails", async () => {
		writeClaude(CLAUDE_A, [user("lynx")]);
		writeCodex();
		await find("lynx");

		// A folder named like a session file makes the Claude listing reject.
		mkdirSync(claudeFile(CLAUDE_B));

		expect(await ids("lynx")).toEqual([CLAUDE_A]);
		expect(await ids("pelican")).toEqual([CODEX]);
	});

	test("ranks a title match above a body match, then newest first", async () => {
		writeClaude(CLAUDE_A, [summary("Unrelated"), user("about the gecko today")], { time: "2026-11-09T10:00:00Z" });
		writeClaude(CLAUDE_B, [summary("Gecko work"), user("nothing else")], { time: "2026-11-01T10:00:00Z" });

		expect(await ids("gecko")).toEqual([CLAUDE_B, CLAUDE_A]);
	});

	test("snippets the title when only the title matched, even with guillemets in the body", async () => {
		writeClaude(CLAUDE_A, [summary("Axolotl\tnotes"), user("il a dit « bonjour »\n\nvoilà")]);

		expect((await find("axolotl"))[0]?.snippet).toBe("«Axolotl» notes");
		expect((await find("voil"))[0]?.snippet).toBe("il a dit « bonjour » «voilà»");
	});

	test("limits results without dropping the other sessions from the index", async () => {
		writeClaude(CLAUDE_A, [user("koala")]);
		writeClaude(CLAUDE_B, [user("koala")]);
		writeClaude(CLAUDE_C, [user("koala")]);

		expect(await find("koala", { limit: 1 })).toHaveLength(1);
		expect(await find("koala", { limit: 0 })).toHaveLength(1);
		expect(await find("koala", { limit: Number.NaN })).toHaveLength(3);
		expect(await find("koala", { limit: 1000 })).toHaveLength(3);
	});

	test("stays in its workspace unless all workspaces are asked for", async () => {
		const other = join(base, "other");
		writeClaude(CLAUDE_A, [user("panda")]);
		writeClaude(CLAUDE_B, [user("panda")], { folder: other });
		await index.syncWorkspace({ cwd: other, roots });

		expect(await ids("panda")).toEqual([CLAUDE_A]);
		expect((await ids("panda", { allWorkspaces: true })).sort()).toEqual([CLAUDE_A, CLAUDE_B]);
		expect(await ids("panda", { allWorkspaces: true, roleOf: (id) => (id === CLAUDE_B ? "worker" : undefined) })).toEqual([CLAUDE_A]);
	});

	test.runIf(process.platform === "win32")("treats folder case as the same workspace on Windows", async () => {
		writeClaude(CLAUDE_A, [user("panda")]);
		await find("panda");

		expect(await ids("panda", { cwd: cwd.toUpperCase(), allWorkspaces: true })).toEqual([CLAUDE_A]);
	});

	test("keeps its index in a database file", async () => {
		writeClaude(CLAUDE_A, [user("quokka")]);
		const dbPath = join(base, "search.db");
		const first = new SessionSearchIndex(dbPath);
		await first.syncWorkspace({ cwd, roots });
		first.close();

		const db = new DatabaseSync(dbPath, { readOnly: true });
		expect(db.prepare("SELECT session_id FROM session_fts WHERE session_fts MATCH 'quokka'").all()).toEqual([{ session_id: CLAUDE_A }]);
		db.close();
		const second = new SessionSearchIndex(dbPath);
		expect((await second.search({ cwd, roots, query: "quokka" })).map((hit) => hit.id)).toEqual([CLAUDE_A]);
		second.close();
	});
});

describe("formatRecallResults", () => {
	const now = Date.parse("2026-11-10T12:00:00Z");
	const hit: SessionSearchHit = {
		id: CLAUDE_A,
		agent: "claude",
		role: "lead",
		title: "Parser work",
		modified: Date.parse("2026-11-07T12:00:00Z"),
		size: 10,
		snippet: "the «parser» is done",
	};

	test("lists agent, id, date, age, title and snippet", () => {
		expect(formatRecallResults("parser", [hit], now)).toBe(
			['1 session matching "parser":', "", "1. [claude, lead] Parser work", `   ${CLAUDE_A}  2026-11-07 (3 days ago)`, "   the «parser» is done"].join("\n"),
		);
	});

	test("says so when nothing matched", () => {
		expect(formatRecallResults("zebra", [], now)).toBe('No sessions match "zebra".');
	});

	test("keeps terminal control characters and line breaks out", () => {
		const nasty = { ...hit, title: "a\u001b[31m\nb", snippet: "" };
		const text = formatRecallResults("q\nr", [nasty, nasty], now);

		expect(text).not.toContain("\u001b");
		expect(text).toContain('2 sessions matching "q r":');
		expect(text).toContain("[claude, lead] a [31m b");
	});
});
