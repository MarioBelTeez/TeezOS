import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Workspace } from "../../main/settings/store.ts";
import type { SessionSummary } from "../../main/sessions/history.ts";
import type { SessionSearchHit } from "../../main/sessions/search.ts";
import { useUi } from "../state/ui.ts";
import { IconButton } from "../shell/IconButton.tsx";
import { SESSIONS_CHANGED, copyText, deletePastSession, openPastSession } from "../chat/session-actions.ts";

/**
 * Every Claude, Antigravity and Codex session run in this folder, wherever it was started. Opening
 * one shows the conversation and continues it: the agent picks up with the
 * full context, as `claude --resume` would.
 */

/** Shorter filters only look at titles already loaded; longer ones search the transcripts. */
const MIN_SEARCH_CHARS = 2;
const SEARCH_DELAY_MS = 180;

/** What a transcript search found, and for which folder and scope. */
type SearchState = { readonly scope: string; readonly query: string; readonly hits: readonly SessionSearchHit[]; readonly failed: boolean };

function ago(timestamp: number): string {
	const minutes = Math.round((Date.now() - timestamp) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.round(hours / 24);
	return days < 30 ? `${days}d ago` : new Date(timestamp).toLocaleDateString();
}

/** A search snippet with its «matched» words marked. */
function snippetNodes(snippet: string): React.ReactNode[] {
	// Splitting on a captured group puts the matches at the odd places.
	return snippet.split(/«(.*?)»/g).map((part, i) =>
		i % 2 === 1 ? (
			<mark key={i} className="bg-red/25 px-0.5 text-text">
				{part}
			</mark>
		) : (
			part
		),
	);
}

export function SessionsPanel({ workspace }: { readonly workspace: Workspace }): React.JSX.Element {
	const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
	const [opening, setOpening] = useState<string | null>(null);
	const [filter, setFilter] = useState("");
	const [allProjects, setAllProjects] = useState(false);
	const [search, setSearch] = useState<SearchState | null>(null);
	const [searching, setSearching] = useState(false);
	/** Refresh also runs the search again. */
	const [round, setRound] = useState(0);
	/** Only the newest search may answer. */
	const request = useRef(0);

	const query = filter.trim();
	const fullText = query.length >= MIN_SEARCH_CHARS;
	const scope = `${workspace.id}:${allProjects ? "all" : "folder"}`;

	const load = (): void => {
		setSessions(null);
		void window.teez.sessions.list(workspace.id).then(setSessions);
	};
	useEffect(load, [workspace.id]);

	const refresh = (): void => {
		load();
		setRound((n) => n + 1);
	};

	useEffect(() => {
		const mine = ++request.current;
		if (!fullText) {
			setSearch(null);
			setSearching(false);
			return;
		}
		setSearching(true);
		const answer = (hits: readonly SessionSearchHit[], failed: boolean): void => {
			if (request.current !== mine) return;
			setSearch({ scope, query, hits, failed });
			setSearching(false);
		};
		const timer = setTimeout(() => {
			window.teez.sessions.search(workspace.id, query, allProjects).then(
				(hits) => answer(hits, false),
				() => answer([], true),
			);
		}, SEARCH_DELAY_MS);
		return () => clearTimeout(timer);
	}, [workspace.id, query, fullText, allProjects, scope, round]);

	// A delete from anywhere (this list or a chat tab) drops the row without a reload.
	useEffect(() => {
		const onChange = (event: Event): void => {
			const detail = (event as CustomEvent<{ workspaceId: string; sessionId: string }>).detail;
			if (detail.workspaceId !== workspace.id) return;
			setSessions((list) => list?.filter((s) => s.id !== detail.sessionId) ?? null);
			setSearch((found) => (found ? { ...found, hits: found.hits.filter((s) => s.id !== detail.sessionId) } : null));
		};
		window.addEventListener(SESSIONS_CHANGED, onChange);
		return () => window.removeEventListener(SESSIONS_CHANGED, onChange);
	}, [workspace.id]);

	/** False for a search hit that another folder ran. */
	const isHere = (session: SessionSummary): boolean => sessions?.some((s) => s.id === session.id && s.agent === session.agent) ?? false;

	const open = async (session: SessionSummary): Promise<void> => {
		setOpening(session.id);
		try {
			// A Claude session only resumes in the folder it ran in.
			if (session.agent === "claude" && !isHere(session) && !(await window.teez.sessions.transcriptFile(workspace.id, session.id, session.agent))) {
				useUi.getState().toast("That session ran in another folder. Open that project to continue it.", "info");
				return;
			}
			await openPastSession(workspace.id, session);
		} finally {
			setOpening(null);
		}
	};

	const menu = (event: React.MouseEvent, session: SessionSummary): void => {
		event.preventDefault();
		useUi.getState().openMenu(event.clientX, event.clientY, [
			{ label: "Open in a chat", disabled: opening !== null, onSelect: () => void open(session) },
			{ separator: true },
			{ label: "Copy title", onSelect: () => copyText(session.title, "Title") },
			{ label: "Copy session ID", onSelect: () => copyText(session.id, "Session ID") },
			{
				label: "Copy resume command",
				onSelect: () =>
					copyText(session.agent === "agy" ? `agy --conversation ${session.id}` : session.agent === "codex" ? `codex resume ${session.id}` : `claude --resume ${session.id}`, "Resume command"),
			},
			{ separator: true },
			{ label: "Refresh list", onSelect: refresh },
			{ label: "Delete session…", danger: true, disabled: !isHere(session), onSelect: () => void deletePastSession(workspace.id, session.id, session.title, session.agent) },
		]);
	};

	const row = (session: SessionSummary, snippet?: string): React.JSX.Element => (
		<button
			key={`${session.agent}:${session.id}`}
			type="button"
			disabled={opening !== null}
			onClick={() => void open(session)}
			onContextMenu={(event) => menu(event, session)}
			className="block w-full border-l-2 border-transparent px-4 py-2 text-left hover:border-red hover:bg-white/[0.03] disabled:opacity-50"
		>
			<p className="line-clamp-2 text-[13px] leading-snug">{session.title}</p>
			{snippet ? <p className="mt-0.5 line-clamp-3 break-words text-[11.5px] leading-snug text-muted">{snippetNodes(snippet)}</p> : null}
			<p className="mt-0.5 font-mono text-[10px] text-muted">
				<span className="mr-1.5 uppercase text-red/90">{session.agent}</span>
				{session.role === "lead" ? <span className="mr-1.5 uppercase text-text">Orchestrator</span> : null}
				{opening === session.id ? "opening…" : ago(session.modified)} · {Math.max(1, Math.round(session.size / 1024))} KB
			</p>
		</button>
	);

	// While the next search runs, the last answer for this scope stays up.
	const found = fullText && search?.scope === scope ? search : null;
	const titled = fullText ? [] : (sessions ?? []).filter((s) => !query || s.title.toLowerCase().includes(query.toLowerCase()));

	return (
		<section className="flex h-full min-h-0 flex-col">
			<header className="flex h-9 shrink-0 items-center justify-between pl-4 pr-1">
				<h2 className="font-condensed text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
					Sessions {sessions ? `· ${sessions.length}` : ""}
				</h2>
				<IconButton label="Refresh" onClick={refresh}>
					<RefreshCw size={14} />
				</IconButton>
			</header>
			<div className="flex gap-1.5 px-3 pb-2">
				<input
					value={filter}
					onChange={(event) => setFilter(event.target.value)}
					placeholder="Search titles & transcripts..."
					className="min-w-0 flex-1 bg-bg px-2 py-1 font-mono text-[11px] text-text outline-none ring-1 ring-border focus:glow"
				/>
				<button
					type="button"
					aria-pressed={allProjects}
					title={allProjects ? "Transcript search covers every indexed folder. Click for this folder only." : "Transcript search covers this folder. Click to include every indexed folder."}
					onClick={() => setAllProjects((all) => !all)}
					className={`shrink-0 px-2 font-mono text-[10px] ring-1 ${allProjects ? "text-text ring-red/60" : "text-muted ring-border hover:text-text"}`}
				>
					{allProjects ? "All" : "This folder"}
				</button>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto">
				{fullText && searching ? (
					<p role="status" className="px-4 pb-1 font-mono text-[11px] text-muted">
						Searching...
					</p>
				) : null}
				{!fullText && sessions === null ? <p className="px-4 font-mono text-[11px] text-muted">Reading…</p> : null}
				{!fullText && sessions?.length === 0 ? (
					<p className="px-4 font-mono text-[11px] leading-relaxed text-muted">
						No sessions have run in this folder yet.
					</p>
				) : null}
				{found && !searching && found.hits.length === 0 ? (
					<p className="px-4 font-mono text-[11px] text-muted">{found.failed ? "The search failed. Refresh to try again." : `Nothing matches "${found.query}".`}</p>
				) : null}
				{found ? found.hits.map((hit) => row(hit, hit.snippet)) : titled.map((session) => row(session))}
			</div>
		</section>
	);
}
