import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { findProjectDir } from "./history.ts";
import { transcriptPath } from "./agy-history.ts";

/**
 * Where a chat's own transcript is on disk, so a chat with another AI can
 * pick up from it ("read this if you need more") instead of being handed a
 * pasted summary. Claude: ~/.claude/projects/<dir>/<id>.jsonl. Antigravity:
 * ~/.gemini/antigravity-cli/brain/<id>/…/transcript.jsonl. Codex:
 * ~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl (newest days first).
 */

export type TranscriptRoots = { readonly claude: string; readonly agy: string; readonly codex: string };

/** Session ids are UUIDs for all three; anything else never reaches the file system. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function newestFirst(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
	} catch {
		return [];
	}
}

/** Codex keeps one folder per day; this many days with chats are looked through. */
const MAX_DAYS = 200;

/** Every Codex session file, newest day first. */
export async function* codexRollouts(root: string): AsyncGenerator<string> {
	let days = 0;
	for (const year of await newestFirst(root)) {
		for (const month of await newestFirst(join(root, year))) {
			for (const day of await newestFirst(join(root, year, month))) {
				if (++days > MAX_DAYS) return;
				const dir = join(root, year, month, day);
				let names: string[];
				try {
					names = await readdir(dir);
				} catch {
					continue; // unreadable day: keep looking
				}
				for (const name of names.sort().reverse()) if (/^rollout-.*\.jsonl$/i.test(name)) yield join(dir, name);
			}
		}
	}
}

async function findCodexRollout(root: string, sessionId: string): Promise<string | null> {
	const suffix = `${sessionId.toLowerCase()}.jsonl`;
	for await (const file of codexRollouts(root)) if (file.toLowerCase().endsWith(suffix)) return file;
	return null;
}

export async function findTranscriptFile(agent: string, sessionId: string, cwd: string, roots: TranscriptRoots): Promise<string | null> {
	if (!SESSION_ID.test(sessionId)) return null;
	if (agent === "claude") {
		const dir = await findProjectDir(roots.claude, cwd);
		const file = dir ? join(dir, `${sessionId}.jsonl`) : null;
		return file && existsSync(file) ? file : null;
	}
	if (agent === "agy") {
		const file = transcriptPath(roots.agy, sessionId);
		return existsSync(file) ? file : null;
	}
	if (agent === "codex") return findCodexRollout(roots.codex, sessionId);
	return null;
}
