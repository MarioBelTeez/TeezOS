import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { listCodexSessions, readCodexTranscript } from "./codex-history.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function file(lines: unknown[]): string {
	const dir = mkdtempSync(join(tmpdir(), "teez-codex-"));
	dirs.push(dir);
	const path = join(dir, "rollout.jsonl");
	writeFileSync(path, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
	return path;
}
const done = (item: unknown): unknown => ({ type: "event_msg", payload: { type: "item_completed", item } });

test("reads what was said and done, and nothing Codex added itself", async () => {
	const items = await readCodexTranscript(
		file([
			{ type: "session_meta", payload: { id: "x" } },
			{ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>" }] } },
			done({ type: "UserMessage", id: "u", content: [{ type: "text", text: "hello" }, { type: "local_image", path: "a.png" }] }),
			done({ type: "Reasoning", id: "r", summary_text: [] }),
			done({ type: "CommandExecution", id: "c1", command: ["pwsh.exe", "-Command", "ls"], status: "completed", aggregated_output: "a.txt", exit_code: 0 }),
			done({ type: "CommandExecution", id: "c2", command: ["pwsh.exe", "-Command", "rm x"], status: "declined", aggregated_output: null }),
			done({ type: "FileChange", id: "f", status: "completed", changes: { "a.ts": { type: "update", unified_diff: "@@ -1 +1 @@", move_path: null } } }),
			done({ type: "AgentMessage", id: "a", content: [{ type: "Text", text: "done" }] }),
			'{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"Agent',
		]),
	);
	expect(items).toMatchObject([
		{ kind: "user", text: "hello\n[1 image]" },
		{ kind: "tool-start", toolUseId: "c1", name: "Bash", input: { command: "ls" } },
		{ kind: "tool-end", toolUseId: "c1", isError: false, content: "a.txt" },
		{ kind: "tool-start", toolUseId: "c2" },
		{ kind: "tool-end", toolUseId: "c2", isError: true, content: "Declined: it did not run." },
		{ kind: "tool-start", name: "Edit", input: { file_path: "a.ts", diff: "@@ -1 +1 @@" } },
		{ kind: "tool-end", toolUseId: "f", isError: false },
		{ kind: "text", text: "done" },
	]);
});

test("a missing file is an empty conversation", async () => {
	expect(await readCodexTranscript(join(tmpdir(), "teez-none.jsonl"))).toEqual([]);
});

test("lists this folder's sessions with their model, newest first, and leaves out empty ones", async () => {
	const root = mkdtempSync(join(tmpdir(), "teez-codex-"));
	dirs.push(root);
	const here = join(root, "project");
	const add = (day: string, id: string, cwd: string, provider: string, ask: string | null): void => {
		const dir = join(root, "2026", "12", day);
		mkdirSync(dir, { recursive: true });
		const lines = [
			{ type: "session_meta", payload: { id, cwd, model_provider: provider } },
			{ type: "turn_context", payload: { model: "m1" } },
			...(ask ? [done({ type: "UserMessage", id: "u", content: [{ type: "text", text: ask }] })] : []),
		];
		writeFileSync(join(dir, `rollout-x-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n"));
	};
	add("01", "a", here, "openai", "first\nline");
	add("02", "b", process.platform === "win32" ? here.toUpperCase() : here, "teez_lab", "second");
	add("02", "c", join(root, "elsewhere"), "openai", "other");
	add("03", "d", here, "openai", null);
	const got = await listCodexSessions(root, here, (provider, model) => `${provider}/${model}`);
	expect(got.map((s) => [s.id, s.agent, s.title, s.model])).toEqual([
		["b", "codex", "second", "teez_lab/m1"],
		["a", "codex", "first line", "openai/m1"],
	]);
	expect(await listCodexSessions(join(root, "none"), here, (_, m) => m)).toEqual([]);
});
