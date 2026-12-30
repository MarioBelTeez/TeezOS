import { useCallback, useEffect, useMemo, useState } from "react";
import { FilePlus2, RefreshCw } from "lucide-react";
import type { InstalledSkill, SkillDraftSummary, SkillScope, SkillTarget, SkillsOverview } from "../../../main/skills/manager.ts";
import { activeWorkspaceIdOf, useSettings } from "../../state/settings.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Note, Row, Section, Segmented } from "./controls.tsx";

/**
 * Procedural skills (SKILL.md folders) shared by Claude Code (.claude/skills)
 * and Codex / Antigravity (.agents/skills). Drafts wait here for a review,
 * installed skills can be edited, synced to every AI or removed.
 */

const field = "w-full border border-border bg-surface px-2 py-1 font-mono text-[11.5px] text-text outline-none focus:border-red/50";
const NAME_RE = /^[a-z0-9-]{1,60}$/;
const NEW_BODY = "## When to Use\n\n## Procedure\n\n## Pitfalls\n\n## Verification\n";

const SCOPE_BADGE: Readonly<Record<SkillScope, string>> = { user: "GLOBAL", vault: "VAULT", workspace: "PROJECT" };
const TARGET_BADGE: Readonly<Record<SkillTarget, string>> = { claude: "CLAUDE", agents: "AGENTS" };
const TARGET_LABEL: Readonly<Record<SkillTarget, string>> = {
	claude: "Claude Code (.claude/skills)",
	agents: "Codex & Antigravity (.agents/skills)",
};
const ALL_TARGETS: readonly SkillTarget[] = ["claude", "agents"];

type ScopeOption = { readonly id: SkillScope; readonly label: string };

type Editor = {
	readonly editing: boolean;
	readonly name: string;
	readonly description: string;
	readonly scope: SkillScope;
	readonly targets: readonly SkillTarget[];
	readonly body: string;
};

type Review = {
	readonly name: string;
	readonly skillMd: string;
	readonly files: readonly string[];
	readonly digest: string;
	readonly scope: SkillScope;
	readonly targets: readonly SkillTarget[];
};

const toast = (text: string, tone: "info" | "error" = "info"): void => useUi.getState().toast(text, tone);

const samePath = (a: string, b: string): boolean => {
	const clean = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
	return clean(a) === clean(b);
};

/** Removes the leading `--- ... ---` block so `save` can write clean frontmatter itself. */
function stripFrontmatter(text: string): string {
	const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(clean);
	return (match ? clean.slice(match[0].length) : clean).replace(/^(?:[ \t]*\r?\n)+/, "");
}

function Badge({ children, tone = "plain" }: { readonly children: React.ReactNode; readonly tone?: "plain" | "hot" }): React.JSX.Element {
	return (
		<span className={`border px-1.5 py-px font-mono text-[10px] uppercase tracking-wider ${tone === "hot" ? "border-red/60 bg-red/15 text-text" : "border-border text-muted"}`}>
			{children}
		</span>
	);
}

function TargetBoxes({ value, onChange }: { readonly value: readonly SkillTarget[]; readonly onChange: (next: readonly SkillTarget[]) => void }): React.JSX.Element {
	return (
		<div className="flex flex-col gap-1">
			{ALL_TARGETS.map((t) => (
				<label key={t} className="flex items-center gap-2 font-mono text-[11.5px]">
					<input
						type="checkbox"
						checked={value.includes(t)}
						onChange={(e) => onChange(e.target.checked ? ALL_TARGETS.filter((x) => x === t || value.includes(x)) : value.filter((x) => x !== t))}
						className="accent-red"
					/>
					{TARGET_LABEL[t]}
				</label>
			))}
		</div>
	);
}

function ScopePicker({ value, options, onChange, locked = false }: { readonly value: SkillScope; readonly options: readonly ScopeOption[]; readonly onChange: (s: SkillScope) => void; readonly locked?: boolean }): React.JSX.Element {
	if (locked) return <Badge tone="hot">{options.find((o) => o.id === value)?.label ?? value}</Badge>;
	return <Segmented value={value} options={options} onChange={(id) => onChange(id as SkillScope)} />;
}

export function SkillsPage(): React.JSX.Element {
	const settings = useSettings((s) => s.settings);
	const workspaceId = activeWorkspaceIdOf(settings) ?? undefined;
	const vaultPath = settings?.vaultPath ?? null;
	const workspacePath = settings?.workspaces.find((w) => w.id === workspaceId)?.path ?? null;

	const [overview, setOverview] = useState<SkillsOverview | null>(null);
	const [query, setQuery] = useState("");
	const [scopeFilter, setScopeFilter] = useState<"all" | SkillScope>("all");
	const [editor, setEditor] = useState<Editor | null>(null);
	const [review, setReview] = useState<Review | null>(null);
	const [busy, setBusy] = useState(false);

	const scopeOptions = useMemo<readonly ScopeOption[]>(() => {
		const options: ScopeOption[] = [{ id: "user", label: "Global (~/)" }];
		if (vaultPath) options.push({ id: "vault", label: "Brain Vault" });
		if (workspacePath && (!vaultPath || !samePath(workspacePath, vaultPath))) options.push({ id: "workspace", label: "Active Project" });
		return options;
	}, [vaultPath, workspacePath]);

	const refresh = useCallback(async (): Promise<void> => {
		setOverview(await window.teez.skills.list(workspaceId));
	}, [workspaceId]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const installed = overview?.installed ?? [];
	const drafts = overview?.drafts ?? [];
	const unsynced = installed.filter((s) => !s.synced);
	const words = query.trim().toLowerCase();
	const shown = installed.filter(
		(s) => (scopeFilter === "all" || s.scope === scopeFilter) && (!words || `${s.name} ${s.description}`.toLowerCase().includes(words)),
	);

	const openReview = async (draft: SkillDraftSummary): Promise<void> => {
		setBusy(true);
		try {
			const preview = await window.teez.skills.previewDraft(draft.name, workspaceId);
			if (!preview.ok) {
				toast(preview.reason, "error");
				return;
			}
			setEditor(null);
			setReview({ name: draft.name, skillMd: preview.skillMd, files: preview.files, digest: preview.digest, scope: "user", targets: ALL_TARGETS });
		} finally {
			setBusy(false);
		}
	};

	const discard = async (name: string): Promise<void> => {
		setBusy(true);
		try {
			const result = await window.teez.skills.discardDraft(name, workspaceId);
			if (!result.ok) toast(result.reason, "error");
			else {
				toast(`Discarded draft ${name}.`);
				if (review?.name === name) setReview(null);
			}
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const install = async (r: Review): Promise<void> => {
		setBusy(true);
		try {
			const result = await window.teez.skills.installDraft({ name: r.name, digest: r.digest, scope: r.scope, targets: r.targets }, workspaceId);
			if (!result.ok) {
				if (result.reason !== "cancelled") toast(result.reason, "error");
				return;
			}
			toast(`Installed ${r.name}.`);
			setReview(null);
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const syncOne = async (skill: InstalledSkill): Promise<void> => {
		setBusy(true);
		try {
			const result = await window.teez.skills.sync(skill.scope, skill.name, workspaceId);
			if (!result.ok) toast(result.reason, "error");
			else toast(`Synced ${skill.name} to all AIs.`);
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const syncAll = async (): Promise<void> => {
		setBusy(true);
		try {
			let done = 0;
			const failures: string[] = [];
			for (const s of unsynced) {
				const result = await window.teez.skills.sync(s.scope, s.name, workspaceId);
				if (result.ok) done += 1;
				else failures.push(`${s.name}: ${result.reason}`);
			}
			if (failures.length === 0) toast(`Synced ${done} skill${done === 1 ? "" : "s"} to all AIs.`);
			else toast(`Synced ${done}, ${failures.length} failed. ${failures[0] ?? ""}`, "error");
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const edit = async (skill: InstalledSkill): Promise<void> => {
		setBusy(true);
		try {
			const detail = await window.teez.skills.read(skill.scope, skill.name, workspaceId);
			if (!detail.ok) {
				toast(detail.reason, "error");
				return;
			}
			setReview(null);
			setEditor({
				editing: true,
				name: detail.name,
				description: detail.description,
				scope: detail.scope,
				targets: detail.targets.length > 0 ? detail.targets : ALL_TARGETS,
				body: stripFrontmatter(detail.skillMd),
			});
		} finally {
			setBusy(false);
		}
	};

	const remove = async (skill: InstalledSkill): Promise<void> => {
		setBusy(true);
		try {
			const result = await window.teez.skills.remove(skill.scope, skill.name, workspaceId);
			if (!result.ok) {
				if (result.reason !== "cancelled") toast(result.reason, "error");
				return;
			}
			toast(`Removed ${skill.name}.`);
			if (editor?.editing && editor.name === skill.name && editor.scope === skill.scope) setEditor(null);
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const newSkill = (): void => {
		setReview(null);
		setEditor({ editing: false, name: "", description: "", scope: "user", targets: ALL_TARGETS, body: NEW_BODY });
	};

	const validate = (e: Editor): string | null => {
		if (!NAME_RE.test(e.name)) return "Name must be 1 to 60 characters: lower case letters, digits and dashes.";
		if (e.description.trim() === "") return "Add a one-line description so the AIs know when to use it.";
		return null;
	};

	const saveInstalled = async (e: Editor): Promise<void> => {
		const problem = validate(e);
		if (problem) return toast(problem, "error");
		setBusy(true);
		try {
			const result = await window.teez.skills.save(
				{ scope: e.scope, name: e.name, description: e.description.trim(), body: e.body, targets: e.targets, overwrite: e.editing },
				workspaceId,
			);
			if (!result.ok) {
				if (result.reason !== "cancelled") toast(result.reason, "error");
				return;
			}
			toast(`Saved ${e.name}.`);
			setEditor(null);
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const saveDraft = async (e: Editor): Promise<void> => {
		const problem = validate(e);
		if (problem) return toast(problem, "error");
		const existsAlready = drafts.some((d) => d.name === e.name);
		if (existsAlready && !window.confirm(`Replace the existing draft "${e.name}"?`)) return;
		setBusy(true);
		try {
			const result = await window.teez.skills.createDraft({ name: e.name, description: e.description.trim(), body: e.body, overwrite: existsAlready }, workspaceId);
			if (!result.ok) {
				toast(result.reason, "error");
				return;
			}
			toast(`Saved ${e.name} as a draft. Review it above to install.`);
			setEditor(null);
			await refresh();
		} finally {
			setBusy(false);
		}
	};

	const noTargets = (targets: readonly SkillTarget[]): boolean => targets.length === 0;

	return (
		<>
			{drafts.length > 0 ? (
				<Section title="Pending Skill Drafts">
					<Note>Drafts written by an AI or saved here. Nothing is installed until you review and approve it.</Note>
					<div className="max-w-3xl space-y-2">
						{drafts.map((draft) => (
							<div key={`${draft.source}-${draft.name}`} className="border border-border bg-surface/40 p-3">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">{draft.name}</span>
									<Badge tone={draft.source === "vault" ? "hot" : "plain"}>{draft.source === "vault" ? "VAULT" : "LOCAL"}</Badge>
									<span className="flex-1" />
									<Button onClick={() => void openReview(draft)} disabled={busy}>Review</Button>
									<Button tone="danger" onClick={() => void discard(draft.name)} disabled={busy}>Discard</Button>
								</div>
								<p className="mt-1 font-mono text-[11px] text-muted">{draft.description}</p>
							</div>
						))}
					</div>
					{review ? (
						<div className="mt-3 max-w-3xl space-y-3 border border-red/40 bg-surface/60 p-3">
							<p className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">Review: {review.name}</p>
							<Row label="Install scope" hint="Where the skill folder is created.">
								<ScopePicker value={review.scope} options={scopeOptions} onChange={(scope) => setReview({ ...review, scope })} />
							</Row>
							<Row label="Targets" hint="Which AIs get a copy.">
								<TargetBoxes value={review.targets} onChange={(targets) => setReview({ ...review, targets })} />
							</Row>
							<div>
								<p className="mb-1 font-mono text-[10px] uppercase text-muted">SKILL.md</p>
								<pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words border border-border bg-bg p-2 font-mono text-[11px] text-text">{review.skillMd}</pre>
							</div>
							<div>
								<p className="mb-1 font-mono text-[10px] uppercase text-muted">Files ({review.files.length})</p>
								<ul className="font-mono text-[11px] text-muted">
									{review.files.map((f) => (
										<li key={f}>{f}</li>
									))}
								</ul>
							</div>
							<div className="flex gap-2">
								<Button tone="hot" onClick={() => void install(review)} disabled={busy || noTargets(review.targets)}>Approve &amp; Install</Button>
								<Button tone="danger" onClick={() => void discard(review.name)} disabled={busy}>Discard</Button>
								<Button onClick={() => setReview(null)} disabled={busy}>Close</Button>
							</div>
						</div>
					) : null}
				</Section>
			) : null}

			<Section title="Procedural Skills">
				<Note>
					Procedural skills (<span className="text-text">SKILL.md</span>) teach Claude Code, Codex and Antigravity reusable workflows. Type <span className="text-text">/learn</span> in any chat to distill a solved task into a new draft.
				</Note>
				<div className="flex max-w-3xl flex-wrap items-center gap-2 py-2">
					<input className={`${field} max-w-60 flex-1`} aria-label="Search skills" placeholder="Search skills..." value={query} onChange={(e) => setQuery(e.target.value)} />
					<Segmented
						value={scopeFilter}
						options={[
							{ id: "all", label: "All" },
							{ id: "user", label: "Global" },
							{ id: "vault", label: "Vault" },
							{ id: "workspace", label: "Project" },
						]}
						onChange={(id) => setScopeFilter(id as "all" | SkillScope)}
					/>
					<span className="flex-1" />
					{unsynced.length > 0 ? (
						<Button onClick={() => void syncAll()} disabled={busy} title="Copy every skill that is missing in one AI into the other">
							<span className="flex items-center gap-1.5">
								<RefreshCw size={12} />
								Sync all unsynced ({unsynced.length})
							</span>
						</Button>
					) : null}
					<Button tone="hot" onClick={newSkill} disabled={busy}>
						<span className="flex items-center gap-1.5">
							<FilePlus2 size={12} />
							+ New skill
						</span>
					</Button>
				</div>

				{editor ? (
					<div className="mb-3 max-w-3xl space-y-1 border border-red/40 bg-surface/60 p-3">
						<p className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">{editor.editing ? `Edit skill: ${editor.name}` : "New skill"}</p>
						<Row label="Name" hint={editor.editing ? "Locked: it is the folder name." : "Lower case letters, digits and dashes."}>
							<input
								className={field}
								aria-label="Skill name"
								value={editor.name}
								disabled={editor.editing}
								maxLength={60}
								placeholder="my-skill"
								onChange={(e) => setEditor({ ...editor, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })}
							/>
						</Row>
						<Row label="Description" hint="One line: when should an AI use this?">
							<input className={field} aria-label="Skill description" value={editor.description} placeholder="Use when ..." onChange={(e) => setEditor({ ...editor, description: e.target.value.replace(/[\r\n]+/g, " ") })} />
						</Row>
						<Row label="Scope" hint={editor.editing ? "Locked to where it is installed." : undefined}>
							<ScopePicker value={editor.scope} options={scopeOptions} locked={editor.editing} onChange={(scope) => setEditor({ ...editor, scope })} />
						</Row>
						<Row label="Targets" hint="Which AIs get a copy.">
							<TargetBoxes value={editor.targets} onChange={(targets) => setEditor({ ...editor, targets })} />
						</Row>
						<div className="pt-2">
							<p className="mb-1 font-mono text-[10px] uppercase text-muted">Instructions (Markdown)</p>
							<textarea
								className={`${field} h-64 resize-y leading-relaxed`}
								aria-label="Skill body"
								spellCheck={false}
								value={editor.body}
								onChange={(e) => setEditor({ ...editor, body: e.target.value })}
							/>
						</div>
						<div className="flex gap-2 pt-2">
							<Button tone="hot" onClick={() => void saveInstalled(editor)} disabled={busy || noTargets(editor.targets)}>Save &amp; Install</Button>
							<Button onClick={() => void saveDraft(editor)} disabled={busy}>Save as Draft</Button>
							<Button onClick={() => setEditor(null)} disabled={busy}>Cancel</Button>
						</div>
					</div>
				) : null}

				{overview === null ? null : shown.length === 0 ? (
					<p className="font-mono text-[11px] text-muted">{installed.length === 0 ? "No skills installed yet. Create one with + New skill." : "No skill matches."}</p>
				) : (
					<div className="max-w-3xl space-y-2">
						{shown.map((skill) => (
							<div key={`${skill.scope}-${skill.name}`} className="border border-border bg-surface/40 p-3">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-condensed text-sm font-semibold uppercase tracking-wider text-text">{skill.name}</span>
									<Badge tone="hot">{SCOPE_BADGE[skill.scope]}</Badge>
									{skill.targets.map((t) => (
										<Badge key={t}>{TARGET_BADGE[t]}</Badge>
									))}
									{skill.synced ? null : <span className="font-mono text-[10px] uppercase text-amber">not synced</span>}
								</div>
								<p className="mt-1 font-mono text-[11px] text-muted">{skill.description}</p>
								<div className="mt-2 flex flex-wrap items-center gap-2">
									<span className="flex-1 font-mono text-[10px] text-muted">{skill.fileCount} file{skill.fileCount === 1 ? "" : "s"}</span>
									{!skill.synced ? <Button onClick={() => void syncOne(skill)} disabled={busy}>Sync to all AIs</Button> : null}
									<Button onClick={() => void edit(skill)} disabled={busy}>View / Edit</Button>
									<Button tone="danger" onClick={() => void remove(skill)} disabled={busy}>Remove</Button>
								</div>
							</div>
						))}
					</div>
				)}
			</Section>
		</>
	);
}
