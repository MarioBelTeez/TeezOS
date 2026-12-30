import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Check, FileDiff, GitMerge, GitPullRequest, MessageSquare, Plus, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import type { Workspace } from "../../main/settings/store.ts";
import type { CheckpointDiff, CheckpointInfo } from "../../main/workspace/checkpoints.ts";
import type { WorktreeDiff, WorktreeInfo } from "../../main/workspace/worktree.ts";
import { useChats } from "../state/chats.ts";
import { useTree } from "../state/tree.ts";
import { useEditor } from "../state/editor.ts";
import { useSettings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { FileIcon, GIT_COLORS } from "../explorer/FileIcon.tsx";
import { IconButton } from "../shell/IconButton.tsx";
import { openGhTerminal } from "../onboarding/github-actions.ts";

type GitTab = "changes" | "worktrees" | "checkpoints";

const TABS: readonly { readonly id: GitTab; readonly label: string }[] = [
	{ id: "changes", label: "Changes" },
	{ id: "worktrees", label: "Worktrees" },
	{ id: "checkpoints", label: "Checkpoints" },
];

const isGitTab = (value: unknown): value is GitTab => TABS.some((t) => t.id === value);

/** A tab asked for while no panel was mounted (but this module loaded): the next one opens on it. */
let requestedTab: GitTab | null = null;
window.addEventListener("teezos:git-tab", (event) => {
	const detail = (event as CustomEvent<unknown>).detail;
	if (isGitTab(detail)) requestedTab = detail;
});

/**
 * Source control: tick files, write a message, commit; pull and push.
 * Only ticked files are committed. In the vault the message style is
 * `vault: <what changed>`, so that is the placeholder there.
 * Worktrees are isolated checkouts per task; checkpoints are shadow-git
 * snapshots, which also work in folders that are not git repositories.
 */
export function GitPanel({ workspace }: { readonly workspace: Workspace }): React.JSX.Element {
	const git = useTree((s) => s.trees[workspace.id]?.git ?? null);
	const refreshGit = useTree((s) => s.refreshGit);
	const [ticked, setTicked] = useState<Readonly<Record<string, boolean>>>({});
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const files = useMemo(() => Object.entries(git?.files ?? {}).sort(([a], [b]) => a.localeCompare(b)), [git]);
	const vaultPath = useSettings((s) => s.settings?.vaultPath);
	const isVault = vaultPath
		? workspace.path.toLowerCase().replace(/[\\/]+$/, "") === vaultPath.toLowerCase().replace(/[\\/]+$/, "")
		: workspace.name.toLowerCase() === "teezmind" || workspace.name.toLowerCase() === "teezos brain";

	useEffect(() => {
		void refreshGit(workspace.id);
	}, [workspace.id, refreshGit]);

	const [tab, setTab] = useState<GitTab>(() => requestedTab ?? "changes");
	useEffect(() => {
		requestedTab = null;
		const onTab = (event: Event): void => {
			const detail = (event as CustomEvent<unknown>).detail;
			if (!isGitTab(detail)) return;
			setTab(detail);
			requestedTab = null;
		};
		window.addEventListener("teezos:git-tab", onTab);
		return () => window.removeEventListener("teezos:git-tab", onTab);
	}, []);

	// Both lists live here so the tab badges are live. Tagged with their workspace
	// so a slow answer for the previous one is never shown.
	const [worktreeList, setWorktreeList] = useState<Tagged<WorktreeInfo>>(null);
	const [checkpointList, setCheckpointList] = useState<Tagged<CheckpointInfo>>(null);
	const loadWorktrees = useCallback(async (): Promise<void> => {
		const items = await window.teez.worktrees.list(workspace.id).catch(() => []);
		setWorktreeList({ workspaceId: workspace.id, items });
	}, [workspace.id]);
	const loadCheckpoints = useCallback(async (): Promise<void> => {
		const items = await window.teez.checkpoints.list(workspace.id).catch(() => []);
		setCheckpointList({ workspaceId: workspace.id, items });
	}, [workspace.id]);
	// Reloaded on every tab switch: chats add worktrees and checkpoints behind the panel's back.
	useEffect(() => {
		void loadWorktrees();
		void loadCheckpoints();
	}, [tab, loadWorktrees, loadCheckpoints]);
	const worktrees = worktreeList?.workspaceId === workspace.id ? worktreeList.items : null;
	const checkpoints = checkpointList?.workspaceId === workspace.id ? checkpointList.items : null;

	// "Create pull request" only when gh can make one (installed and signed in); the cached status, so no wait.
	const [ghReady, setGhReady] = useState(false);
	useEffect(() => {
		let live = true;
		void window.teez.github.status().then((s) => live && setGhReady(s.installed && s.signedIn));
		return () => {
			live = false;
		};
	}, [workspace.id]);

	// Nothing is ticked until you tick it: a change you did not make (another
	// agent's unfinished work in a shared tree) must not ride along by default.
	useEffect(() => {
		setTicked((previous) => Object.fromEntries(files.map(([path]) => [path, previous[path] ?? false])));
	}, [files]);

	const chosen = files.filter(([path]) => ticked[path]).map(([path]) => path);

	const run = async (label: string, action: () => Promise<{ ok: boolean; output: string }>): Promise<void> => {
		setBusy(label);
		try {
			const result = await action();
			useUi.getState().toast(result.output || (result.ok ? `${label} done.` : `${label} failed.`), result.ok ? "success" : "error");
			if (result.ok && label === "Commit") setMessage("");
		} finally {
			setBusy(null);
			void refreshGit(workspace.id);
		}
	};

	const counts: Record<GitTab, number> = { changes: 0, worktrees: worktrees?.length ?? 0, checkpoints: checkpoints?.length ?? 0 };
	const noRepo = <p className="p-4 font-mono text-[11px] text-muted">This folder is not a git repository. Checkpoints still work.</p>;

	return (
		<section className="flex h-full min-h-0 flex-col">
			<div role="tablist" aria-label="Source control views" className="flex shrink-0 border-b border-border px-2">
				{TABS.map(({ id, label }) => (
					<button
						key={id}
						type="button"
						role="tab"
						aria-selected={tab === id}
						onClick={() => setTab(id)}
						className={`-mb-px flex h-8 min-w-0 cursor-pointer items-center gap-1 border-b-2 px-2 font-condensed text-[11px] font-semibold uppercase tracking-wider transition-colors ${
							tab === id ? "border-red text-text" : "border-transparent text-muted hover:text-text"
						}`}
					>
						<span className="truncate">{label}</span>
						{counts[id] > 0 ? <span className="bg-surface-2 px-1 font-mono text-[9px] text-muted">{counts[id]}</span> : null}
					</button>
				))}
			</div>
			{tab === "checkpoints" ? (
				<CheckpointsView key={workspace.id} workspaceId={workspace.id} checkpoints={checkpoints} reload={loadCheckpoints} />
			) : !git ? (
				noRepo
			) : tab === "worktrees" ? (
				<WorktreesView key={workspace.id} workspaceId={workspace.id} worktrees={worktrees} reload={loadWorktrees} />
			) : (
				<>
					<header className="flex h-9 shrink-0 items-center justify-between pl-4 pr-1">
						<h2 className="font-condensed text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
							{git.branch} {git.ahead ? `↑${git.ahead}` : ""} {git.behind ? `↓${git.behind}` : ""}
						</h2>
						<div className="flex">
							<IconButton label="Pull (fast-forward only)" disabled={busy !== null} onClick={() => void run("Pull", () => window.teez.git.pull(workspace.id))}>
								<ArrowDownToLine size={14} />
							</IconButton>
							<IconButton label="Push" disabled={busy !== null} onClick={() => void run("Push", () => window.teez.git.push(workspace.id))}>
								<ArrowUpFromLine size={14} />
							</IconButton>
							{ghReady && git.branch && !git.branch.startsWith("(") ? (
								<IconButton label={`Create pull request for ${git.branch} (gh, in the browser)`} onClick={() => openGhTerminal("gh-pr-create", workspace.id)}>
									<GitPullRequest size={14} />
								</IconButton>
							) : null}
							<IconButton label="Refresh" onClick={() => void refreshGit(workspace.id)}>
								<RefreshCw size={14} />
							</IconButton>
						</div>
					</header>
					<div className="px-3 pb-2">
						<textarea
							value={message}
							onChange={(event) => setMessage(event.target.value)}
							rows={2}
							placeholder={isVault ? "vault: what changed" : "Commit message"}
							className="w-full resize-none bg-bg px-2 py-1.5 font-mono text-[12px] text-text outline-none ring-1 ring-border focus:glow"
						/>
						<button
							type="button"
							disabled={busy !== null || !message.trim() || chosen.length === 0}
							onClick={() => void run("Commit", () => window.teez.git.commit(workspace.id, chosen, message))}
							className="mt-1.5 flex w-full items-center justify-center gap-2 cut-corner bg-red py-1.5 font-condensed text-xs font-semibold uppercase tracking-wider disabled:bg-border disabled:text-muted"
						>
							<Check size={13} />
							{busy === "Commit" ? "Committing…" : `Commit ${chosen.length} file${chosen.length === 1 ? "" : "s"}`}
						</button>
					</div>
					<div className="min-h-0 flex-1 overflow-y-auto pb-4">
						{files.length === 0 ? <p className="px-4 font-mono text-[11px] text-muted">No changes.</p> : (
							<label className="flex items-center gap-2 px-3 py-1 font-mono text-[10px] text-muted">
								<input
									type="checkbox"
									checked={chosen.length === files.length}
									onChange={(event) => setTicked(Object.fromEntries(files.map(([path]) => [path, event.target.checked])))}
									className="accent-[#e8002d]"
								/>
								{chosen.length} of {files.length} selected
							</label>
						)}
						{files.map(([path, letter]) => {
							const clean = path.replace(/\/$/, "");
							const name = clean.split("/").at(-1) ?? clean;
							return (
								<div key={path} className="group flex items-center gap-2 px-3 py-0.5 text-[12.5px] hover:bg-white/[0.03]">
									<input
										type="checkbox"
										checked={!!ticked[path]}
										onChange={(event) => setTicked({ ...ticked, [path]: event.target.checked })}
										className="accent-[#e8002d]"
										aria-label={`Include ${path}`}
									/>
									<button
										type="button"
										disabled={path.endsWith("/")}
										onClick={() => void useEditor.getState().open(workspace.id, clean, { diff: letter === "M" || letter === "R" })}
										className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
										title={path}
									>
										<FileIcon name={name} kind={path.endsWith("/") ? "dir" : "file"} />
										<span className="truncate" style={{ color: GIT_COLORS[letter] }}>{name}</span>
										<span className="truncate font-mono text-[10px] text-muted">{clean.slice(0, clean.length - name.length)}</span>
									</button>
									<span className="font-mono text-[10px]" style={{ color: GIT_COLORS[letter] }}>{letter}</span>
								</div>
							);
						})}
					</div>
				</>
			)}
		</section>
	);
}

type Tagged<T> = { readonly workspaceId: string; readonly items: readonly T[] } | null;

/** An open inline diff: `data` is null while it loads. */
type OpenDiff<T> = { readonly id: string; readonly data: T | null } | null;

const INPUT_CLASS = "min-w-0 flex-1 bg-bg px-2 py-1 font-mono text-[11px] text-text outline-none ring-1 ring-border focus:glow";
const PRIMARY_CLASS =
	"flex shrink-0 cursor-pointer items-center gap-1 cut-corner bg-red px-2.5 py-1 font-condensed text-[11px] font-semibold uppercase tracking-wider text-on-red disabled:cursor-default disabled:bg-border disabled:text-muted";
const BADGE_CLASS = "shrink-0 bg-surface-2 px-1.5 font-mono text-[9px] uppercase text-muted";

const failure = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** One action at a time per view; a rejected call becomes a toast, never a stuck button. */
function useBusy(): readonly [boolean, (action: () => Promise<void>) => Promise<void>] {
	const [busy, setBusy] = useState(false);
	const run = useCallback(async (action: () => Promise<void>): Promise<void> => {
		setBusy(true);
		try {
			await action();
		} catch (error) {
			useUi.getState().toast(failure(error), "error");
		} finally {
			setBusy(false);
		}
	}, []);
	return [busy, run];
}

/** Click to open a diff under its row, click again to close it. */
function useInlineDiff<T>(load: (id: string) => Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }>) {
	const [open, setOpen] = useState<OpenDiff<T>>(null);
	const toggle = async (id: string): Promise<void> => {
		if (open?.id === id) {
			setOpen(null);
			return;
		}
		setOpen({ id, data: null });
		const result = await load(id).catch((error: unknown) => ({ ok: false as const, reason: failure(error) }));
		if (!result.ok) useUi.getState().toast(result.reason, "error");
		// Ignored if another row was opened, or this one closed, while it loaded.
		setOpen((now) => (now?.id !== id ? now : result.ok ? { id, data: result.value } : null));
	};
	return { open, toggle, close: () => setOpen(null) };
}

function RowAction({
	icon,
	label,
	onClick,
	disabled = false,
	pressed,
}: {
	readonly icon: React.ReactNode;
	readonly label: string;
	readonly onClick: () => void;
	readonly disabled?: boolean;
	readonly pressed?: boolean;
}): React.JSX.Element {
	return (
		<button
			type="button"
			disabled={disabled}
			aria-pressed={pressed}
			onClick={onClick}
			className={`flex cursor-pointer items-center gap-1 px-1.5 py-0.5 font-condensed text-[11px] uppercase tracking-wider ring-1 ring-border transition-colors disabled:cursor-default disabled:opacity-30 ${
				pressed ? "text-red" : "text-muted hover:text-text"
			}`}
		>
			{icon}
			{label}
		</button>
	);
}

function patchLineClass(line: string): string {
	if (line.startsWith("+++ ") || line.startsWith("--- ")) return "text-muted";
	if (line.startsWith("+")) return "text-[#73c991]";
	if (line.startsWith("-")) return "text-red";
	return line.startsWith("@@") ? "text-muted" : "text-text";
}

function DiffPreview({
	files,
	stat,
	patch,
	truncated,
}: {
	readonly files: readonly { readonly path: string; readonly letter: keyof typeof GIT_COLORS }[];
	readonly stat: string;
	readonly patch: string;
	readonly truncated: boolean;
}): React.JSX.Element {
	if (files.length === 0) return <p className="mt-2 font-mono text-[10px] text-muted">No differences.</p>;
	return (
		<div className="mt-2 flex flex-col gap-1.5">
			<ul className="max-h-24 overflow-y-auto font-mono text-[10px]">
				{files.map((file) => (
					<li key={file.path} className="flex gap-1.5" title={file.path}>
						<span className="w-3 shrink-0" style={{ color: GIT_COLORS[file.letter] }}>{file.letter}</span>
						<span className="truncate text-text">{file.path}</span>
					</li>
				))}
			</ul>
			{stat ? <pre className="max-h-24 shrink-0 overflow-auto font-mono text-[10px] text-muted">{stat}</pre> : null}
			{patch ? (
				<pre className="max-h-72 overflow-auto bg-bg p-2 font-mono text-[10px] leading-snug ring-1 ring-border">
					{patch.split("\n").map((line, index) => (
						<div key={index} className={patchLineClass(line)}>{line || " "}</div>
					))}
				</pre>
			) : null}
			{truncated ? <p className="font-mono text-[10px] text-muted">Patch truncated.</p> : null}
		</div>
	);
}

function WorktreesView({
	workspaceId,
	worktrees,
	reload,
}: {
	readonly workspaceId: string;
	readonly worktrees: readonly WorktreeInfo[] | null;
	readonly reload: () => Promise<void>;
}): React.JSX.Element {
	const refreshGit = useTree((s) => s.refreshGit);
	const [slug, setSlug] = useState("");
	const [merging, setMerging] = useState<string | null>(null);
	const [commitMessage, setCommitMessage] = useState("");
	const [busy, run] = useBusy();
	const diff = useInlineDiff<WorktreeDiff>((id) => window.teez.worktrees.diff(workspaceId, id));

	const createChat = (): Promise<void> =>
		run(async () => {
			// openChat reports its own failure.
			if (await useChats.getState().openChat(workspaceId, { worktree: slug.trim() || true })) setSlug("");
			await reload();
		});

	const openIn = (wt: WorktreeInfo): Promise<void> =>
		run(async () => {
			await useChats.getState().openChat(workspaceId, { existingWorktree: { id: wt.id, branch: wt.branch, path: wt.path }, title: wt.name });
		});

	const merge = (wt: WorktreeInfo, message?: string): Promise<void> =>
		run(async () => {
			const result = await window.teez.worktrees.merge(workspaceId, wt.id, message);
			useUi.getState().toast(result.ok ? result.value.summary || `Merged ${result.value.mergedBranch}.` : result.reason, result.ok ? "success" : "error");
			if (result.ok) {
				setMerging(null);
				setCommitMessage("");
				diff.close();
			}
			// A failed merge can still have committed inside the worktree, so reload either way.
			await Promise.all([refreshGit(workspaceId), reload()]);
		});

	const onMerge = (wt: WorktreeInfo): void => {
		if (wt.dirtyCount === 0) {
			void merge(wt);
			return;
		}
		setMerging(merging === wt.id ? null : wt.id);
		setCommitMessage("");
	};

	const remove = (wt: WorktreeInfo): Promise<void> =>
		run(async () => {
			// Forced removal asks for confirmation in the main process.
			const result = await window.teez.worktrees.remove(workspaceId, wt.id, wt.dirtyCount > 0 || wt.ahead > 0);
			if (!result.ok && result.reason !== "cancelled") useUi.getState().toast(result.reason, "error");
			if (result.ok) diff.close();
			await reload();
		});

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<form
				className="flex shrink-0 gap-1.5 px-3 py-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy) void createChat();
				}}
			>
				<input
					value={slug}
					onChange={(event) => setSlug(event.target.value)}
					placeholder="Task or branch slug (optional)"
					aria-label="Task or branch slug"
					className={INPUT_CLASS}
				/>
				<button type="submit" disabled={busy} className={PRIMARY_CLASS}>
					<Plus size={12} />
					Isolated chat
				</button>
			</form>
			<div className="min-h-0 flex-1 overflow-y-auto pb-4">
				{worktrees === null ? <p className="px-4 font-mono text-[11px] text-muted">Loading...</p> : null}
				{worktrees?.length === 0 ? <p className="px-4 font-mono text-[11px] text-muted">No worktrees yet.</p> : null}
				{worktrees?.map((wt) => (
					<article key={wt.id} className="border-b border-border px-3 py-2">
						<h3 className="truncate text-[13px] font-semibold text-text" title={wt.path}>{wt.name}</h3>
						<p className="truncate font-mono text-[10px] text-muted" title={`${wt.branch} (from ${wt.baseBranch})`}>
							{wt.branch} (from {wt.baseBranch})
						</p>
						<div className="mt-1 flex flex-wrap gap-1">
							<span className={BADGE_CLASS}>+{wt.ahead} ahead</span>
							{wt.dirtyCount > 0 ? <span className={BADGE_CLASS}>{wt.dirtyCount} uncommitted</span> : null}
						</div>
						<div className="mt-1.5 flex flex-wrap gap-1">
							<RowAction icon={<MessageSquare size={11} />} label="Chat" disabled={busy} onClick={() => void openIn(wt)} />
							<RowAction icon={<FileDiff size={11} />} label="Diff" pressed={diff.open?.id === wt.id} onClick={() => void diff.toggle(wt.id)} />
							<RowAction icon={<GitMerge size={11} />} label="Merge" disabled={busy} pressed={merging === wt.id} onClick={() => onMerge(wt)} />
							<RowAction icon={<Trash2 size={11} />} label="Remove" disabled={busy} onClick={() => void remove(wt)} />
						</div>
						{merging === wt.id && wt.dirtyCount > 0 ? (
							<form
								className="mt-1.5 flex gap-1.5"
								onSubmit={(event) => {
									event.preventDefault();
									if (!busy && commitMessage.trim()) void merge(wt, commitMessage.trim());
								}}
							>
								<input
									value={commitMessage}
									onChange={(event) => setCommitMessage(event.target.value)}
									placeholder="Commit message before merging"
									aria-label="Commit message before merging"
									className={INPUT_CLASS}
								/>
								<button type="submit" disabled={busy || !commitMessage.trim()} className={PRIMARY_CLASS}>
									Commit &amp; merge
								</button>
							</form>
						) : null}
						{diff.open?.id !== wt.id ? null : diff.open.data ? (
							<DiffPreview files={diff.open.data.files} stat={diff.open.data.stat} patch={diff.open.data.patch} truncated={diff.open.data.truncated} />
						) : (
							<p className="mt-2 font-mono text-[10px] text-muted">Loading diff...</p>
						)}
					</article>
				))}
			</div>
		</div>
	);
}

function relativeAge(timestamp: number): string {
	const minutes = Math.floor((Date.now() - timestamp) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

const KIND_LABELS: Record<CheckpointInfo["kind"], string> = { auto: "AUTO", manual: "MANUAL", "pre-restore": "SAFETY" };

function differences(count: number): string {
	if (count === 0) return "0 differences";
	return count === 1 ? "1 file differs" : `${count} files differ`;
}

function CheckpointsView({
	workspaceId,
	checkpoints,
	reload,
}: {
	readonly workspaceId: string;
	readonly checkpoints: readonly CheckpointInfo[] | null;
	readonly reload: () => Promise<void>;
}): React.JSX.Element {
	const refreshGit = useTree((s) => s.refreshGit);
	const [label, setLabel] = useState("");
	const [busy, run] = useBusy();
	const diff = useInlineDiff<CheckpointDiff>((id) => window.teez.checkpoints.diff(workspaceId, id));

	const save = (): Promise<void> =>
		run(async () => {
			const result = await window.teez.checkpoints.create(workspaceId, label.trim() || "Manual checkpoint");
			if (result.ok) {
				setLabel("");
				useUi.getState().toast("Checkpoint saved.", "success");
			} else {
				useUi.getState().toast(result.reason, "error");
			}
			await reload();
		});

	const restore = (id: string): Promise<void> =>
		run(async () => {
			// The main process asks for confirmation first.
			const result = await window.teez.checkpoints.restore(workspaceId, id);
			if (!result.ok) {
				if (result.reason === "cancelled") return;
				useUi.getState().toast(result.reason, "error");
			} else {
				useUi.getState().toast(`Restored ${result.value.restoredFiles} files, removed ${result.value.removedFiles} added files.`, "success");
				diff.close();
			}
			// A rollback that stopped part way has still changed files.
			await Promise.all([reload(), refreshGit(workspaceId)]);
		});

	const remove = (id: string): Promise<void> =>
		run(async () => {
			const result = await window.teez.checkpoints.remove(workspaceId, id);
			if (!result.ok) useUi.getState().toast(result.reason, "error");
			else if (diff.open?.id === id) diff.close();
			await reload();
		});

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<form
				className="flex shrink-0 gap-1.5 px-3 pt-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy) void save();
				}}
			>
				<input
					value={label}
					onChange={(event) => setLabel(event.target.value)}
					placeholder="Checkpoint label (optional)"
					aria-label="Checkpoint label"
					className={INPUT_CLASS}
				/>
				<button type="submit" disabled={busy} className={PRIMARY_CLASS}>
					<Save size={12} />
					Save
				</button>
			</form>
			<div className="flex shrink-0 items-start gap-1 py-1 pl-3 pr-1">
				<p className="flex-1 font-mono text-[10px] text-muted">
					A checkpoint is captured automatically before each chat turn. A rollback saves a safety checkpoint first.
				</p>
				<IconButton label="Refresh checkpoints" disabled={busy} onClick={() => void reload()}>
					<RefreshCw size={14} />
				</IconButton>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto pb-4">
				{checkpoints === null ? <p className="px-4 font-mono text-[11px] text-muted">Loading...</p> : null}
				{checkpoints?.length === 0 ? <p className="px-4 font-mono text-[11px] text-muted">No checkpoints yet.</p> : null}
				{checkpoints?.map((cp) => (
					<article key={cp.id} className="border-b border-border px-3 py-2">
						<div className="flex items-center gap-1.5">
							<span className={BADGE_CLASS}>{KIND_LABELS[cp.kind]}</span>
							<h3 className="truncate text-[13px] text-text" title={cp.label}>{cp.label}</h3>
						</div>
						<p className="font-mono text-[10px] text-muted">
							{[relativeAge(cp.createdAt), cp.agent, cp.filesChanged === undefined ? null : differences(cp.filesChanged)].filter(Boolean).join(" · ")}
						</p>
						<div className="mt-1.5 flex flex-wrap gap-1">
							<RowAction icon={<FileDiff size={11} />} label="Diff" pressed={diff.open?.id === cp.id} onClick={() => void diff.toggle(cp.id)} />
							<RowAction icon={<RotateCcw size={11} />} label="Restore" disabled={busy} onClick={() => void restore(cp.id)} />
							<RowAction icon={<Trash2 size={11} />} label="Delete" disabled={busy} onClick={() => void remove(cp.id)} />
						</div>
						{diff.open?.id !== cp.id ? null : diff.open.data ? (
							<DiffPreview
								files={diff.open.data.files.map((file) => ({ path: file.path, letter: file.status }))}
								stat={diff.open.data.stat}
								patch={diff.open.data.patch}
								truncated={diff.open.data.truncated}
							/>
						) : (
							<p className="mt-2 font-mono text-[10px] text-muted">Loading diff...</p>
						)}
					</article>
				))}
			</div>
		</div>
	);
}
