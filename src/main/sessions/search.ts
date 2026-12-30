import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { listAgySessions, readAgyTranscript } from "./agy-history.ts";
import { listCodexSessions, readCodexTranscript } from "./codex-history.ts";
import { listSessions, readTranscript, type HistoryItem, type SessionAgent, type SessionSummary } from "./history.ts";
import { withRoles, type SessionRole } from "./roles.ts";
import { findTranscriptFile, type TranscriptRoots } from "./transcript-file.ts";

/**
 * Full text search over past sessions of all three agents. The index is a
 * cache of the transcripts on disk: each search first brings the folder's
 * sessions up to date, re-reading only the files whose time or size changed.
 */

export type SyncOptions = {
	readonly cwd: string;
	readonly roots: TranscriptRoots;
	readonly roleOf?: (id: string) => SessionRole | undefined;
	readonly modelOf?: (provider: string, model: string) => string;
	/** How many sessions per agent are indexed, newest first. */
	readonly limit?: number;
};

export type SessionSearchOptions = SyncOptions & {
	readonly query: string;
	/** Also match sessions of other folders indexed earlier. `limit` caps the results. */
	readonly allWorkspaces?: boolean;
};

export type SessionSearchHit = SessionSummary & { readonly snippet: string };

const DEFAULT_RESULTS = 30;
const MAX_RESULTS = 100;
const MAX_TOKENS = 12;
const MAX_TOOL_CHARS = 300;
const MAX_BODY_CHARS = 120_000;
const DAY_MS = 86_400_000;
/** Marks a match inside SQLite; control characters never survive into the indexed text. */
const MATCH_OPEN = "\u0002";
const MATCH_CLOSE = "\u0003";

const AGENTS: readonly SessionAgent[] = ["claude", "agy", "codex"];

const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim();
const keyOf = (agent: string, sessionId: string): string => `${agent}:${sessionId}`;

function workspaceKeyOf(cwd: string): string {
	const full = resolve(cwd);
	return process.platform === "win32" ? full.toLowerCase() : full;
}

/** Every word of the input as a quoted prefix, so nothing typed is ever read as FTS5 syntax. */
export function buildFtsQuery(raw: string): string | null {
	const tokens = (raw.normalize("NFC").match(/[\p{L}\p{N}_]+/gu) ?? []).filter((token) => /[\p{L}\p{N}]/u.test(token)).slice(0, MAX_TOKENS);
	return tokens.length > 0 ? tokens.map((token) => `"${token.replaceAll('"', '""')}"*`).join(" ") : null;
}

/** The values in a tool's input, unescaped, so paths and multi-line commands split into real words. */
function inputText(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);
	if (typeof value !== "object" || value === null) return "";
	return Object.values(value).map(inputText).join(" ");
}

function itemText(item: HistoryItem): string {
	if (item.kind === "user" || item.kind === "text") return item.text;
	if (item.kind === "tool-start") return `${item.name}: ${inputText(item.input).slice(0, MAX_TOOL_CHARS)}`;
	return "";
}

/** The searchable text of a transcript. Past the cap the oldest text is dropped. */
function bodyOf(items: readonly HistoryItem[]): string {
	const parts: string[] = [];
	let room = MAX_BODY_CHARS;
	for (let i = items.length - 1; i >= 0 && room > 0; i -= 1) {
		const item = items[i];
		const text = item ? oneLine(itemText(item)) : "";
		if (!text) continue;
		const part = text.slice(-room);
		parts.push(part);
		room -= part.length + 1;
	}
	return parts.reverse().join("\n");
}

async function readItems(session: SessionSummary, options: SyncOptions): Promise<HistoryItem[] | null> {
	const { cwd, roots } = options;
	try {
		if (session.agent === "claude") return await readTranscript(roots.claude, cwd, session.id);
		if (session.agent === "agy") return await readAgyTranscript(roots.agy, session.id);
		const file = await findTranscriptFile("codex", session.id, cwd, roots);
		return file ? await readCodexTranscript(file) : null;
	} catch {
		return null; // not indexed this time, so the next sync tries again
	}
}

/** What is on disk now, and which agents could be listed at all. */
async function listAll(options: SyncOptions): Promise<{ sessions: SessionSummary[]; listed: ReadonlySet<string> }> {
	const { cwd, roots, limit } = options;
	const modelOf = options.modelOf ?? ((_provider: string, model: string) => model);
	const results = await Promise.allSettled([
		listSessions(roots.claude, cwd, limit),
		listAgySessions(roots.agy, cwd, limit),
		listCodexSessions(roots.codex, cwd, modelOf, limit),
	]);
	const sessions: SessionSummary[] = [];
	const listed = new Set<string>();
	results.forEach((result, i) => {
		const agent = AGENTS[i];
		if (!agent || result.status !== "fulfilled") return;
		listed.add(agent);
		sessions.push(...result.value);
	});
	return { sessions: withRoles(sessions, options.roleOf ?? (() => undefined)), listed };
}

export class SessionSearchIndex {
	readonly #db: DatabaseSync;

	constructor(dbPath: string) {
		this.#db = new DatabaseSync(dbPath);
		// The app and the command line may have the same file open.
		this.#db.exec(`
			PRAGMA busy_timeout = 5000;
			PRAGMA journal_mode = WAL;
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS session_meta (
				workspace_key TEXT NOT NULL,
				agent TEXT NOT NULL,
				session_id TEXT NOT NULL,
				title TEXT NOT NULL,
				modified INTEGER NOT NULL,
				size INTEGER NOT NULL,
				role TEXT,
				model TEXT,
				PRIMARY KEY (workspace_key, agent, session_id)
			);
			CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
				workspace_key UNINDEXED, agent UNINDEXED, session_id UNINDEXED, title, body, tokenize = 'unicode61'
			);
		`);
	}

	close(): void {
		this.#db.close();
	}

	async syncWorkspace(options: SyncOptions): Promise<void> {
		const workspace = workspaceKeyOf(options.cwd);
		const { sessions, listed } = await listAll(options);
		const rows = this.#db.prepare("SELECT agent, session_id, title, modified, size, role, model FROM session_meta WHERE workspace_key = ?").all(workspace);
		const known = new Map(rows.map((row) => [keyOf(String(row["agent"]), String(row["session_id"])), row]));

		const present = new Set(sessions.map((s) => keyOf(s.agent, s.id)));
		const gone = rows.filter((row) => listed.has(String(row["agent"])) && !present.has(keyOf(String(row["agent"]), String(row["session_id"]))));
		if (gone.length > 0) {
			this.#write(() => {
				for (const row of gone) this.#remove(workspace, String(row["agent"]), String(row["session_id"]));
			});
		}

		for (const session of sessions) {
			const old = known.get(keyOf(session.agent, session.id));
			if (old && old["modified"] === session.modified && old["size"] === session.size) {
				const retitled = old["title"] !== session.title;
				if (retitled || old["role"] !== (session.role ?? null) || old["model"] !== (session.model ?? null)) {
					this.#write(() => {
						this.#saveMeta(workspace, session);
						if (retitled) {
							this.#db
								.prepare("UPDATE session_fts SET title = ? WHERE workspace_key = ? AND agent = ? AND session_id = ?")
								.run(session.title, workspace, session.agent, session.id);
						}
					});
				}
				continue;
			}
			const items = await readItems(session, options);
			if (!items) continue;
			const body = bodyOf(items);
			this.#write(() => {
				this.#remove(workspace, session.agent, session.id);
				this.#saveMeta(workspace, session);
				this.#db
					.prepare("INSERT INTO session_fts (workspace_key, agent, session_id, title, body) VALUES (?, ?, ?, ?, ?)")
					.run(workspace, session.agent, session.id, session.title, body);
			});
		}
	}

	async search(options: SessionSearchOptions): Promise<SessionSearchHit[]> {
		const { query, limit, allWorkspaces, roleOf, ...rest } = options;
		// `limit` is about results here: passing it on would drop older sessions from the index.
		await this.syncWorkspace(roleOf ? { ...rest, roleOf } : rest);
		const match = buildFtsQuery(query);
		if (!match) return [];
		const wanted = Number.isFinite(limit) ? Math.min(MAX_RESULTS, Math.max(1, Math.trunc(limit ?? DEFAULT_RESULTS))) : DEFAULT_RESULTS;
		const workspace = allWorkspaces ? null : workspaceKeyOf(options.cwd);

		const rows = this.#db
			.prepare(
				`SELECT m.agent, m.session_id, m.title, m.modified, m.size, m.role, m.model,
				        snippet(session_fts, 4, char(2), char(3), '...', 18) AS body_snippet,
				        snippet(session_fts, 3, char(2), char(3), '...', 18) AS title_snippet
				 FROM session_fts
				 JOIN session_meta AS m
				   ON m.workspace_key = session_fts.workspace_key AND m.agent = session_fts.agent AND m.session_id = session_fts.session_id
				 WHERE session_fts MATCH ? AND (? IS NULL OR session_fts.workspace_key = ?)
				 ORDER BY bm25(session_fts, 0, 0, 0, 5.0, 1.0), m.modified DESC`,
			)
			.iterate(match, workspace, workspace);

		const hits: SessionSearchHit[] = [];
		const seen = new Set<string>();
		for (const row of rows) {
			const agent = AGENTS.find((name) => name === row["agent"]);
			const id = String(row["session_id"]);
			// An Antigravity conversation can belong to several folders.
			if (!agent || seen.has(keyOf(agent, id))) continue;
			seen.add(keyOf(agent, id));
			// Other folders were not just synced, so their stored role may be out of date.
			const role = roleOf ? roleOf(id) : row["role"];
			if (role === "helper" || role === "worker") continue;
			const body = String(row["body_snippet"] ?? "");
			const snippet = body.includes(MATCH_OPEN) ? body : String(row["title_snippet"] ?? "");
			hits.push({
				id,
				agent,
				title: String(row["title"]),
				modified: Number(row["modified"]),
				size: Number(row["size"]),
				...(role === "lead" ? { role } : {}),
				...(typeof row["model"] === "string" ? { model: row["model"] } : {}),
				snippet: oneLine(snippet.replaceAll(MATCH_OPEN, "«").replaceAll(MATCH_CLOSE, "»")),
			});
			if (hits.length >= wanted) break;
		}
		return hits;
	}

	#write(change: () => void): void {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			change();
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}

	#remove(workspace: string, agent: string, sessionId: string): void {
		for (const table of ["session_meta", "session_fts"]) {
			this.#db.prepare(`DELETE FROM ${table} WHERE workspace_key = ? AND agent = ? AND session_id = ?`).run(workspace, agent, sessionId);
		}
	}

	#saveMeta(workspace: string, session: SessionSummary): void {
		this.#db
			.prepare("INSERT OR REPLACE INTO session_meta (workspace_key, agent, session_id, title, modified, size, role, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
			.run(workspace, session.agent, session.id, session.title, session.modified, session.size, session.role ?? null, session.model ?? null);
	}
}

function ageOf(modified: number, now: number): string {
	const days = Math.max(0, Math.floor((now - modified) / DAY_MS));
	if (days === 0) return "today";
	return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** The output of `teezos recall`. */
export function formatRecallResults(query: string, hits: readonly SessionSearchHit[], now: number = Date.now()): string {
	const asked = oneLine(query);
	if (hits.length === 0) return `No sessions match "${asked}".`;
	const entries = hits.map((hit, i) => {
		const who = hit.role ? `${hit.agent}, ${hit.role}` : hit.agent;
		const when = hit.modified > 0 ? `${new Date(hit.modified).toISOString().slice(0, 10)} (${ageOf(hit.modified, now)})` : "unknown date";
		const lines = [`${i + 1}. [${who}] ${oneLine(hit.title)}`, `   ${hit.id}  ${when}`];
		const snippet = oneLine(hit.snippet);
		if (snippet) lines.push(`   ${snippet}`);
		return lines.join("\n");
	});
	const count = hits.length === 1 ? "1 session" : `${hits.length} sessions`;
	return `${count} matching "${asked}":\n\n${entries.join("\n\n")}`;
}
