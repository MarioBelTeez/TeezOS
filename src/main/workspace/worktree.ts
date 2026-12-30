import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { locateGit } from "../system/which.ts";
import { readGitStatus, SAFE_GIT, type GitLetter } from "./git.ts";
import { resolveInside, resolveInsideReal, toRelative } from "./guard.ts";

/**
 * Git worktree sandboxes: each task gets its own checkout on its own branch,
 * so an agent can work without touching the folder the user has open.
 *
 * The registry lives beside the worktrees, never inside one, so `git status`
 * in a sandbox stays clean. It is only trusted for names and base commits:
 * the folder and branch are always derived from the id, so an edited registry
 * cannot point a removal somewhere else.
 */

export type WorktreeInfo = {
	readonly id: string;
	readonly workspaceId: string;
	readonly name: string;
	readonly branch: string;
	readonly baseBranch: string;
	readonly baseCommit: string;
	readonly path: string;
	readonly createdAt: number;
	readonly headShort: string;
	readonly ahead: number;
	readonly behind: number;
	readonly dirtyCount: number;
	readonly changedFiles: readonly string[];
};

export type WorktreeDiff = {
	readonly id: string;
	readonly branch: string;
	readonly baseRef: string;
	readonly files: readonly { readonly path: string; readonly letter: GitLetter }[];
	readonly stat: string;
	readonly patch: string;
	readonly truncated: boolean;
};

export type WorktreeResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly reason: string };

type Scope = { readonly repoRoot: string; readonly worktreesRoot: string; readonly workspaceId: string };
type Target = Scope & { readonly worktreeId: string };

type Entry = {
	readonly id: string;
	readonly name: string;
	readonly branch: string;
	readonly baseBranch: string;
	readonly baseCommit: string;
	readonly path: string;
	readonly createdAt: number;
};

const BRANCH_PREFIX = "teezos/";
const ID_PATTERN = /^[a-z0-9-]{1,32}-[0-9a-f]{6}$/;
const DEFAULT_PATCH_BYTES = 24_000;

function done<T>(value: T): WorktreeResult<T> {
	return { ok: true, value };
}

function fail<T>(reason: string): WorktreeResult<T> {
	return { ok: false, reason };
}

/* ------------------------------------------------------------------ git -- */

type Run = {
	readonly ok: boolean;
	readonly stdout: string;
	readonly stderr: string;
	/** The output was longer than the buffer: stdout holds only the start. */
	readonly overflow: boolean;
};

function git(cwd: string, args: readonly string[], timeout = 60_000): Promise<Run> {
	const gitBin = locateGit();
	if (!gitBin) return Promise.resolve({ ok: false, stdout: "", stderr: "Git was not found on PATH.", overflow: false });
	return new Promise((resolve) => {
		execFile(
			gitBin,
			["--no-optional-locks", ...SAFE_GIT, ...args],
			{ cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
			(error, stdout, stderr) =>
				resolve({
					ok: !error,
					stdout,
					stderr: stderr || (error?.message ?? ""),
					overflow: error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
				}),
		);
	});
}

const said = (run: Run): string => `${run.stdout}${run.stderr}`.trim();

/** Trimmed stdout, or null when the command failed. */
async function ask(cwd: string, args: readonly string[]): Promise<string | null> {
	const run = await git(cwd, args);
	return run.ok ? run.stdout.trim() : null;
}

/** The commit a ref names, or null. A ref starting with "-" is never an option. */
function commitOf(cwd: string, ref: string): Promise<string | null> {
	return ask(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
}

export async function isGitRepo(repoRoot: string): Promise<boolean> {
	if (!existsSync(repoRoot)) return false;
	return (await ask(repoRoot, ["rev-parse", "--is-inside-work-tree"])) === "true";
}

/* ------------------------------------------------------------ registry -- */

export function slugifyWorktreeName(raw?: string): string {
	const slug = (raw ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+/, "")
		.slice(0, 32)
		.replace(/-+$/, "");
	return slug || "task";
}

/** `<worktreesRoot>/<workspaceId>`, refusing an id that is not one plain folder name. */
function homeOf(scope: Scope): string {
	const inside = resolveInside(scope.worktreesRoot, scope.workspaceId);
	if (!inside.ok || /[\\/]/.test(scope.workspaceId) || ["", "."].includes(scope.workspaceId)) {
		throw new Error("The workspace id is not a plain folder name.");
	}
	return inside.path;
}

function isEntry(value: unknown): value is Entry {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	return (
		["id", "name", "branch", "baseBranch", "baseCommit", "path"].every((key) => typeof record[key] === "string") &&
		typeof record["createdAt"] === "number" &&
		ID_PATTERN.test(String(record["id"]))
	);
}

/** A missing registry is empty. A damaged one throws, so it is never overwritten. */
async function readRegistry(home: string): Promise<Entry[]> {
	let raw: string;
	try {
		raw = await readFile(path.join(home, "index.json"), "utf8");
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error("The worktree registry (index.json) is damaged.");
	}
	if (!Array.isArray(parsed)) throw new Error("The worktree registry (index.json) is damaged.");
	return parsed.filter(isEntry);
}

async function writeRegistry(home: string, entries: readonly Entry[]): Promise<void> {
	await mkdir(home, { recursive: true });
	const temp = path.join(home, `index.${randomBytes(4).toString("hex")}.tmp`);
	await writeFile(temp, `${JSON.stringify(entries, null, "\t")}\n`, "utf8");
	await rename(temp, path.join(home, "index.json"));
}

const queues = new Map<string, Promise<unknown>>();

/** One change at a time per repository, so two calls cannot lose each other's work. */
async function exclusive<T>(repoRoot: string, task: () => Promise<WorktreeResult<T>>): Promise<WorktreeResult<T>> {
	const key = path.resolve(repoRoot).toLowerCase();
	const next = (queues.get(key) ?? Promise.resolve())
		.then(task)
		.catch((error: unknown) => fail<T>(error instanceof Error ? error.message : String(error)));
	queues.set(key, next);
	try {
		return await next;
	} finally {
		if (queues.get(key) === next) queues.delete(key);
	}
}

/* --------------------------------------------------------------- lookup -- */

/** One spelling per folder: real path, and case-folded where the disk ignores case. */
function canonical(folder: string): string {
	let real = path.resolve(folder);
	try {
		real = realpathSync.native(real);
	} catch {
		// Gone from disk: the resolved spelling is all there is.
	}
	return process.platform === "win32" ? real.toLowerCase() : real;
}

/** Every checkout git knows for this repository. Null when git cannot say. */
async function knownWorktrees(repoRoot: string): Promise<Set<string> | null> {
	const run = await git(repoRoot, ["worktree", "list", "--porcelain", "-z"]);
	if (!run.ok) return null;
	return new Set(
		run.stdout
			.split("\0")
			.filter((field) => field.startsWith("worktree "))
			.map((field) => canonical(field.slice("worktree ".length))),
	);
}

type Found = { readonly home: string; readonly entry: Entry; readonly folder: string; readonly branch: string };

/** A registered worktree whose folder is proven to sit inside the managed home. */
async function find(target: Target): Promise<WorktreeResult<Found>> {
	const home = homeOf(target);
	const entry = (await readRegistry(home)).find((candidate) => candidate.id === target.worktreeId);
	if (!entry) return fail("No managed worktree has that id.");
	const inside = resolveInsideReal(home, entry.id);
	if (!inside.ok) return fail(inside.reason);
	if (toRelative(canonical(inside.path), canonical(target.repoRoot)) !== null) {
		return fail("Refused: that folder holds the repository itself.");
	}
	return done({ home, entry, folder: inside.path, branch: `${BRANCH_PREFIX}${entry.id}` });
}

/** A found worktree that is also on disk and belongs to this repository. */
async function findLive(target: Target): Promise<WorktreeResult<Found>> {
	const found = await find(target);
	if (!found.ok) return found;
	const known = await knownWorktrees(target.repoRoot);
	if (!known || !existsSync(found.value.folder) || !known.has(canonical(found.value.folder))) {
		return fail("The worktree is no longer on disk.");
	}
	return found;
}

async function describe(scope: Scope, entry: Entry, folder: string): Promise<WorktreeInfo> {
	const base = (await commitOf(folder, entry.baseBranch)) === null ? entry.baseCommit : entry.baseBranch;
	const [status, head, counts] = await Promise.all([
		readGitStatus(folder),
		ask(folder, ["rev-parse", "--short", "HEAD"]),
		ask(folder, ["rev-list", "--left-right", "--count", "--end-of-options", `${base}...HEAD`]),
	]);
	const [behind = "0", ahead = "0"] = (counts ?? "").split(/\s+/);
	const changedFiles = status ? Object.keys(status.files) : [];
	return {
		id: entry.id,
		workspaceId: scope.workspaceId,
		name: entry.name,
		branch: `${BRANCH_PREFIX}${entry.id}`,
		baseBranch: entry.baseBranch,
		baseCommit: entry.baseCommit,
		path: folder,
		createdAt: entry.createdAt,
		headShort: head ?? "",
		ahead: Number(ahead) || 0,
		behind: Number(behind) || 0,
		dirtyCount: changedFiles.length,
		changedFiles,
	};
}

/* ------------------------------------------------------- create and list -- */

export async function createWorktree(
	options: Scope & { readonly name?: string; readonly baseBranch?: string },
): Promise<WorktreeResult<WorktreeInfo>> {
	const { repoRoot } = options;
	return exclusive(repoRoot, async () => {
		const home = homeOf(options);
		if (!(await isGitRepo(repoRoot))) return fail("This folder is not a git repository.");
		const head = await commitOf(repoRoot, "HEAD");
		if (!head) return fail("The repository has no commits yet. Make a first commit, then try again.");

		const current =
			(await ask(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"])) ??
			(await ask(repoRoot, ["rev-parse", "--short", "HEAD"])) ??
			head;
		const baseBranch = options.baseBranch?.trim() || current;
		const baseCommit = await commitOf(repoRoot, baseBranch);
		if (!baseCommit) return fail(`The base branch "${baseBranch}" does not exist.`);

		const entries = await readRegistry(home);
		const slug = slugifyWorktreeName(options.name);
		const id = `${slug}-${randomBytes(3).toString("hex")}`;
		const branch = `${BRANCH_PREFIX}${id}`;
		const folder = path.join(home, id);
		await mkdir(home, { recursive: true });

		const added = await git(repoRoot, ["worktree", "add", "-b", branch, folder, baseCommit], 300_000);
		if (!added.ok) return fail(`Git could not create the worktree: ${said(added)}`);

		const entry: Entry = {
			id,
			name: options.name?.trim() || slug,
			branch,
			baseBranch,
			baseCommit,
			path: folder,
			// Strictly increasing, so "newest first" holds within one millisecond.
			createdAt: Math.max(Date.now(), ...entries.map((other) => other.createdAt + 1)),
		};
		try {
			await writeRegistry(home, [...entries, entry]);
		} catch (error) {
			await git(repoRoot, ["worktree", "remove", "--force", folder]);
			await git(repoRoot, ["branch", "-D", branch]);
			throw error;
		}
		return done(await describe(options, entry, folder));
	});
}

export async function listWorktrees(options: Scope): Promise<WorktreeInfo[]> {
	const home = homeOf(options);
	if (!(await isGitRepo(options.repoRoot))) return [];
	await git(options.repoRoot, ["worktree", "prune"]);
	const known = await knownWorktrees(options.repoRoot);
	if (!known) return [];

	const live = (await readRegistry(home)).flatMap((entry) => {
		const inside = resolveInsideReal(home, entry.id);
		return inside.ok && existsSync(inside.path) && known.has(canonical(inside.path)) ? [{ entry, folder: inside.path }] : [];
	});
	const list = await Promise.all(live.map(({ entry, folder }) => describe(options, entry, folder)));
	return list.sort((a, b) => b.createdAt - a.createdAt);
}

/* ----------------------------------------------------------------- diff -- */

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color"] as const;

/** `--name-status -z`: a code, then one path, or two for a rename or copy. */
function parseNameStatus(raw: string, files: Map<string, GitLetter>): void {
	const fields = raw.split("\0");
	for (let i = 0; i < fields.length; i += 1) {
		const code = fields[i]?.[0];
		if (!code) continue;
		if (code === "R" || code === "C") i += 1; // skip the original path
		i += 1;
		const file = fields[i];
		if (!file) continue;
		files.set(file, code === "A" || code === "C" ? "A" : code === "D" ? "D" : code === "R" ? "R" : code === "U" ? "C" : "M");
	}
}

/** The first `limit` bytes, without cutting a character in half. */
function clip(text: string, limit: number): string {
	const bytes = Buffer.from(text, "utf8");
	let end = Math.max(0, limit);
	if (bytes.length <= end) return text;
	while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
	return bytes.subarray(0, end).toString("utf8");
}

export async function diffWorktree(
	options: Target & { readonly maxPatchBytes?: number },
): Promise<WorktreeResult<WorktreeDiff>> {
	return exclusive(options.repoRoot, async () => {
		const found = await findLive(options);
		if (!found.ok) return found;
		const { entry, folder, branch } = found.value;
		const limit = options.maxPatchBytes ?? DEFAULT_PATCH_BYTES;
		const base = await commitOf(folder, entry.baseCommit);
		if (!base) return fail("The commit this worktree started from no longer exists.");

		const [names, stat, patch, status] = await Promise.all([
			git(folder, ["diff", ...DIFF_FLAGS, "--name-status", "-z", base, "--"]),
			git(folder, ["diff", ...DIFF_FLAGS, "--stat", base, "--"]),
			git(folder, ["diff", ...DIFF_FLAGS, base, "--"]),
			git(folder, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]),
		]);
		const broken = [names, stat, status, ...(patch.overflow ? [] : [patch])].find((run) => !run.ok);
		if (broken) return fail(`Git could not read the changes: ${broken.stderr.trim()}`);

		const files = new Map<string, GitLetter>();
		parseNameStatus(names.stdout, files);

		const untracked: string[] = [];
		const fields = status.stdout.split("\0");
		for (let i = 0; i < fields.length; i += 1) {
			const line = fields[i] ?? "";
			if (line.startsWith("? ")) untracked.push(line.slice(2));
			else if (line.startsWith("u ")) files.set(line.split(" ").slice(10).join(" "), "C");
			else if (line.startsWith("2 ")) i += 1; // the next field is the original path
		}

		// `git diff <commit>` leaves untracked files out, and new files are most of an agent's work.
		let text = patch.stdout;
		let overflow = patch.overflow;
		for (const file of untracked) {
			files.set(file, "U");
			if (Buffer.byteLength(text) > limit) continue;
			// --no-index exits 1 when the two sides differ, so only the output matters.
			const added = await git(folder, ["diff", ...DIFF_FLAGS, "--no-index", "--", "/dev/null", file]);
			text += added.stdout;
			overflow ||= added.overflow;
		}

		return done({
			id: entry.id,
			branch,
			baseRef: entry.baseBranch,
			files: [...files].map(([file, letter]) => ({ path: file, letter })).sort((a, b) => a.path.localeCompare(b.path)),
			stat: [stat.stdout.trimEnd(), ...untracked.map((file) => ` ${file} | new, untracked`)].filter(Boolean).join("\n"),
			patch: clip(text, limit),
			truncated: overflow || Buffer.byteLength(text) > limit,
		});
	});
}

/* ---------------------------------------------------------------- merge -- */

/** Number of changed paths, or null when git cannot tell (never read that as clean). */
async function dirtyCount(folder: string): Promise<number | null> {
	const run = await git(folder, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
	return run.ok ? run.stdout.split("\0").filter(Boolean).length : null;
}

export async function mergeWorktree(
	options: Target & { readonly autoCommitMessage?: string },
): Promise<WorktreeResult<{ mergedBranch: string; commit: string; summary: string }>> {
	const { repoRoot } = options;
	return exclusive(repoRoot, async () => {
		const found = await findLive(options);
		if (!found.ok) return found;
		const { entry, folder, branch } = found.value;

		const currentRepoRef =
			(await ask(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"])) ??
			(await ask(repoRoot, ["rev-parse", "--short", "HEAD"]));
		if (currentRepoRef !== entry.baseBranch) {
			return fail(
				`Switch the repository back to "${entry.baseBranch}" before merging (currently on "${currentRepoRef ?? "detached HEAD"}").`,
			);
		}
		if ((await ask(folder, ["symbolic-ref", "--quiet", "--short", "HEAD"])) !== branch) {
			return fail(`The worktree is not on its own branch. Check out ${branch} there first.`);
		}
		// Checked before anything else: aborting later must never undo a merge the user started.
		if ((await commitOf(repoRoot, "MERGE_HEAD")) !== null) {
			return fail("The repository already has a merge in progress. Finish or abort it first.");
		}

		const dirty = await dirtyCount(folder);
		if (dirty === null) return fail("Git could not check the worktree for uncommitted changes.");
		if (dirty > 0) {
			const message = options.autoCommitMessage?.trim();
			if (!message) return fail("The worktree has uncommitted changes. Commit them first or pass a commit message.");
			// add -A is safe here and only here: the sandbox belongs to this one task.
			const staged = await git(folder, ["add", "-A"]);
			if (!staged.ok) return fail(`Git could not stage the changes: ${said(staged)}`);
			const committed = await git(folder, ["commit", "-m", message], 300_000);
			if (!committed.ok) return fail(`Git could not commit the changes: ${said(committed)}`);
		}

		const ahead = await ask(repoRoot, ["rev-list", "--count", `HEAD..refs/heads/${branch}`]);
		if (ahead === null) return fail("Git could not compare the branches.");
		if (Number(ahead) === 0) return fail("No new commits to merge from this worktree.");

		const merged = await git(repoRoot, ["merge", "--no-edit", "--no-autostash", branch], 300_000);
		if (!merged.ok) {
			if ((await commitOf(repoRoot, "MERGE_HEAD")) !== null) {
				const aborted = await git(repoRoot, ["merge", "--abort"]);
				if (!aborted.ok) return fail(`Merge failed and could not be aborted. Run "git merge --abort" yourself. ${said(merged)}`);
			}
			return fail(`Merge failed, the repository was left as it was: ${said(merged)}`);
		}
		const commit = await commitOf(repoRoot, "HEAD");
		return done({ mergedBranch: branch, commit: commit ?? "", summary: said(merged) });
	});
}

/* --------------------------------------------------------------- remove -- */

/**
 * Unlink junctions and symlinks that lead out of the worktree before git
 * deletes it: Git for Windows can follow a junction and empty its target.
 * Only the link goes. Tracked links are git's own and are left to it.
 */
async function unlinkOutwardLinks(root: string, folder: string): Promise<void> {
	for (const item of await readdir(folder, { withFileTypes: true })) {
		const full = path.join(folder, item.name);
		const info = await lstat(full);
		if (info.isSymbolicLink()) {
			if (toRelative(canonical(root), canonical(full)) !== null) continue;
			const tracked = await ask(root, ["--literal-pathspecs", "ls-files", "--", path.relative(root, full)]);
			if (tracked !== "") continue;
			// A junction is removed with rmdir on some Windows versions, unlink on others.
			await unlink(full).catch(() => rmdir(full));
		} else if (info.isDirectory()) {
			await unlinkOutwardLinks(root, full);
		}
	}
}

export async function removeWorktree(options: Target & { readonly force?: boolean }): Promise<WorktreeResult<void>> {
	const { repoRoot } = options;
	const force = options.force === true;
	return exclusive(repoRoot, async () => {
		const found = await find(options);
		if (!found.ok) return found;
		const { home, entry, folder, branch } = found.value;

		if (existsSync(folder)) {
			const known = await knownWorktrees(repoRoot);
			if (!known?.has(canonical(folder))) return fail("That folder is not a worktree of this repository.");
			if (!force) {
				const dirty = await dirtyCount(folder);
				if (dirty === null) return fail("Git could not check the worktree for uncommitted changes.");
				if (dirty > 0) return fail("The worktree has uncommitted changes. Commit them or remove it with force.");
			}
			await unlinkOutwardLinks(folder, folder);
			const removed = await git(repoRoot, ["worktree", "remove", ...(force ? ["--force"] : []), folder], 300_000);
			if (!removed.ok) return fail(`Git could not remove the worktree: ${said(removed)}`);
		}

		await git(repoRoot, ["worktree", "prune"]);
		// Without force, -d keeps a branch that still holds unmerged commits.
		await git(repoRoot, ["branch", force ? "-D" : "-d", branch]);
		await writeRegistry(home, (await readRegistry(home)).filter((other) => other.id !== entry.id));
		return done(undefined);
	});
}

/* -------------------------------------------------------------- reports -- */

export function formatWorktreesReport(list: readonly WorktreeInfo[]): string {
	if (list.length === 0) return "No worktrees.";
	return list
		.map((wt) =>
			[
				`${wt.id}  ${wt.name}`,
				`  branch: ${wt.branch} (from ${wt.baseBranch}) at ${wt.headShort}`,
				`  ahead ${wt.ahead}, behind ${wt.behind}, uncommitted ${wt.dirtyCount}`,
				`  path: ${wt.path}`,
			].join("\n"),
		)
		.join("\n\n");
}

export function formatWorktreeDiff(diff: WorktreeDiff): string {
	const header = `${diff.branch} compared with ${diff.baseRef}`;
	if (diff.files.length === 0) return `${header}\nNo changes.`;
	return [
		header,
		diff.files.map((file) => `${file.letter}  ${file.path}`).join("\n"),
		diff.stat,
		diff.patch.trimEnd(),
		diff.truncated ? "[patch truncated]" : "",
	]
		.filter(Boolean)
		.join("\n\n");
}
