import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { locateGit } from "../system/which.ts";
import {
	createWorktree,
	diffWorktree,
	formatWorktreeDiff,
	formatWorktreesReport,
	isGitRepo,
	listWorktrees,
	mergeWorktree,
	removeWorktree,
	slugifyWorktreeName,
	type WorktreeInfo,
	type WorktreeResult,
} from "./worktree.ts";

/** Real git in temporary folders: the behaviour that matters here is git's own. */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let temp: string;
let repoRoot: string;
let worktreesRoot: string;

const git = (cwd: string, ...args: string[]): string =>
	execFileSync(locateGit() ?? "git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: "pipe" }).trim();

const write = (root: string, file: string, text: string): void => writeFileSync(path.join(root, file), text);
const read = (root: string, file: string): string => readFileSync(path.join(root, file), "utf8");

function initRepo(folder: string): void {
	mkdirSync(folder, { recursive: true });
	git(folder, "init", "-b", "main");
	git(folder, "config", "user.name", "Test");
	git(folder, "config", "user.email", "test@example.com");
	git(folder, "config", "commit.gpgsign", "false");
	git(folder, "config", "core.autocrlf", "false");
}

function commit(folder: string, file: string, text: string): void {
	write(folder, file, text);
	git(folder, "add", "--", file);
	git(folder, "commit", "-m", `change ${file}`);
}

function unwrap<T>(result: WorktreeResult<T>): T {
	if (!result.ok) throw new Error(result.reason);
	return result.value;
}

function reasonOf<T>(result: WorktreeResult<T>): string {
	if (result.ok) throw new Error("Expected a refusal.");
	return result.reason;
}

const scope = () => ({ repoRoot, worktreesRoot, workspaceId: "ws1" });
const create = async (name = "task"): Promise<WorktreeInfo> => unwrap(await createWorktree({ ...scope(), name }));
const target = (wt: WorktreeInfo) => ({ ...scope(), worktreeId: wt.id });

beforeEach(() => {
	temp = realpathSync.native(mkdtempSync(path.join(tmpdir(), "teezos-wt-")));
	repoRoot = path.join(temp, "repo");
	worktreesRoot = path.join(temp, "worktrees");
	initRepo(repoRoot);
	commit(repoRoot, "a.txt", "one\n");
});

afterEach(() => {
	try {
		rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	} catch {
		// Transient Windows git.exe handle under full-suite concurrency; OS temp cleanup handles leftovers.
	}
});

describe("slugifyWorktreeName", () => {
	test.each([
		["Auth Fix!", "auth-fix"],
		["  --Déjà vu--  ", "d-j-vu"],
		["../..", "task"],
		["", "task"],
		[`${"a".repeat(31)} b`, "a".repeat(31)],
		["x".repeat(50), "x".repeat(32)],
	])("%j becomes %j", (raw, slug) => {
		expect(slugifyWorktreeName(raw)).toBe(slug);
	});

	test("defaults without a name", () => {
		expect(slugifyWorktreeName()).toBe("task");
	});
});

describe("create and list", { timeout: 25_000 }, () => {
	test("isGitRepo tells a repository from a plain or missing folder", async () => {
		expect(await isGitRepo(repoRoot)).toBe(true);
		expect(await isGitRepo(path.join(temp, "missing"))).toBe(false);
	});

	test("creates a clean checkout on its own branch", async () => {
		const wt = await create("Auth Fix");
		expect(wt.id).toMatch(/^auth-fix-[0-9a-f]{6}$/);
		expect(wt).toMatchObject({ name: "Auth Fix", branch: `teezos/${wt.id}`, baseBranch: "main", ahead: 0, behind: 0, dirtyCount: 0 });
		expect(wt.path).toBe(path.join(worktreesRoot, "ws1", wt.id));
		expect(git(wt.path, "status", "--porcelain")).toBe("");
		expect(existsSync(path.join(worktreesRoot, "ws1", "index.json"))).toBe(true);
	});

	test("lists newest first with live counts", async () => {
		const first = await create("first");
		const second = await create("second");
		commit(first.path, "b.txt", "two\n");
		write(first.path, "c.txt", "three\n");
		commit(repoRoot, "main.txt", "moved on\n");

		const list = await listWorktrees(scope());
		expect(list.map((wt) => wt.id)).toEqual([second.id, first.id]);
		expect(list[1]).toMatchObject({ ahead: 1, behind: 1, dirtyCount: 1, changedFiles: ["c.txt"] });
		expect(formatWorktreesReport(list)).toContain(first.branch);
		expect(formatWorktreesReport([])).toBe("No worktrees.");
	});

	test("concurrent creates are all recorded", async () => {
		await Promise.all([create("one"), create("two"), create("three")]);
		expect(await listWorktrees(scope())).toHaveLength(3);
	});

	test("drops a worktree whose folder was deleted, and can still remove its record", async () => {
		const wt = await create();
		rmSync(wt.path, { recursive: true, force: true });
		expect(await listWorktrees(scope())).toEqual([]);
		unwrap(await removeWorktree(target(wt)));
		expect(git(repoRoot, "branch", "--list", wt.branch)).toBe("");
	});

	test("records the short sha as base when HEAD is detached", async () => {
		git(repoRoot, "checkout", "--detach");
		const wt = await create();
		expect(wt.baseBranch).toBe(git(repoRoot, "rev-parse", "--short", "HEAD"));
	});

	test("refuses a repository without commits, a bad base and a bad workspace id", async () => {
		const empty = path.join(temp, "empty");
		initRepo(empty);
		expect(reasonOf(await createWorktree({ ...scope(), repoRoot: empty }))).toContain("no commits");
		expect(reasonOf(await createWorktree({ ...scope(), baseBranch: "--force" }))).toContain("does not exist");
		expect(reasonOf(await createWorktree({ ...scope(), workspaceId: ".." }))).not.toBe("");
	});

	test("does not overwrite a damaged registry", async () => {
		await create();
		const registry = path.join(worktreesRoot, "ws1", "index.json");
		writeFileSync(registry, "{ broken");
		expect(reasonOf(await createWorktree(scope()))).toContain("damaged");
		expect(readFileSync(registry, "utf8")).toBe("{ broken");
	});
});

describe("diffWorktree", { timeout: 25_000 }, () => {
	test("combines committed, uncommitted and untracked changes", async () => {
		const wt = await create();
		commit(wt.path, "committed.txt", "from a commit\n");
		write(wt.path, "a.txt", "edited\n");
		write(wt.path, "new file.txt", "brand new\n");

		const diff = unwrap(await diffWorktree(target(wt)));
		expect(diff.files).toEqual([
			{ path: "a.txt", letter: "M" },
			{ path: "committed.txt", letter: "A" },
			{ path: "new file.txt", letter: "U" },
		]);
		expect(diff.patch).toContain("+from a commit");
		expect(diff.patch).toContain("+edited");
		expect(diff.patch).toContain("+brand new");
		expect(diff.stat).toContain("new file.txt");
		expect(diff.truncated).toBe(false);
		expect(formatWorktreeDiff(diff)).toContain("U  new file.txt");
	});

	test("caps the patch", async () => {
		const wt = await create();
		write(wt.path, "big.txt", "é\n".repeat(2_000));
		const diff = unwrap(await diffWorktree({ ...target(wt), maxPatchBytes: 500 }));
		expect(diff.truncated).toBe(true);
		expect(Buffer.byteLength(diff.patch)).toBeLessThanOrEqual(500);
		expect(diff.patch).not.toContain("\uFFFD");
	});

	test("refuses an unknown id", async () => {
		expect(reasonOf(await diffWorktree({ ...scope(), worktreeId: "../repo" }))).toContain("No managed worktree");
	});
});

describe("mergeWorktree", { timeout: 25_000 }, () => {
	test("wants a commit message for uncommitted work, then merges it", async () => {
		const wt = await create();
		write(wt.path, "feature.txt", "done\n");
		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("uncommitted changes");

		const merged = unwrap(await mergeWorktree({ ...target(wt), autoCommitMessage: "add feature" }));
		expect(merged.mergedBranch).toBe(wt.branch);
		expect(merged.commit).toBe(git(repoRoot, "rev-parse", "HEAD"));
		expect(read(repoRoot, "feature.txt")).toBe("done\n");
	});

	test("refuses when there is nothing new", async () => {
		const wt = await create();
		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("No new commits");
	});

	test("aborts a conflicting merge and leaves the repository clean", async () => {
		const wt = await create();
		commit(wt.path, "a.txt", "theirs\n");
		commit(repoRoot, "a.txt", "ours\n");
		const before = git(repoRoot, "rev-parse", "HEAD");

		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("Merge failed");
		expect(git(repoRoot, "rev-parse", "HEAD")).toBe(before);
		expect(git(repoRoot, "status", "--porcelain")).toBe("");
		expect(read(repoRoot, "a.txt")).toBe("ours\n");
	});

	test("keeps the user's uncommitted edit when it overlaps", async () => {
		const wt = await create();
		commit(wt.path, "a.txt", "theirs\n");
		write(repoRoot, "a.txt", "unsaved work\n");
		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("Merge failed");
		expect(read(repoRoot, "a.txt")).toBe("unsaved work\n");
	});

	test("never aborts a merge the user already started", async () => {
		const wt = await create();
		commit(wt.path, "feature.txt", "done\n");
		git(repoRoot, "checkout", "-b", "side");
		commit(repoRoot, "side.txt", "side\n");
		git(repoRoot, "checkout", "main");
		git(repoRoot, "merge", "--no-ff", "--no-commit", "side");

		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("already has a merge");
		expect(git(repoRoot, "rev-parse", "--verify", "MERGE_HEAD")).not.toBe("");
	});

	test("refuses when the worktree switched to another branch", async () => {
		const wt = await create();
		git(wt.path, "checkout", "-b", "elsewhere");
		expect(reasonOf(await mergeWorktree(target(wt)))).toContain("not on its own branch");
	});
});

describe("removeWorktree", { timeout: 25_000 }, () => {
	test("removes a clean worktree and its branch", async () => {
		const wt = await create();
		unwrap(await removeWorktree(target(wt)));
		expect(existsSync(wt.path)).toBe(false);
		expect(git(repoRoot, "branch", "--list", wt.branch)).toBe("");
		expect(await listWorktrees(scope())).toEqual([]);
	});

	test("needs force to discard uncommitted work", async () => {
		const wt = await create();
		write(wt.path, "wip.txt", "wip\n");
		expect(reasonOf(await removeWorktree(target(wt)))).toContain("uncommitted");
		expect(existsSync(wt.path)).toBe(true);
		unwrap(await removeWorktree({ ...target(wt), force: true }));
		expect(existsSync(wt.path)).toBe(false);
	});

	test("keeps an unmerged branch unless forced", async () => {
		const wt = await create();
		commit(wt.path, "kept.txt", "kept\n");
		unwrap(await removeWorktree(target(wt)));
		expect(git(repoRoot, "branch", "--list", wt.branch)).toContain(wt.branch);
	});

	test("never empties a folder reached through a link inside the worktree", async () => {
		const outside = path.join(temp, "outside");
		mkdirSync(outside);
		write(outside, "precious.txt", "keep me\n");
		write(repoRoot, path.join(".git", "info", "exclude"), "linked\n");
		const wt = await create();
		symlinkSync(outside, path.join(wt.path, "linked"), "junction");

		unwrap(await removeWorktree({ ...target(wt), force: true }));
		expect(existsSync(wt.path)).toBe(false);
		expect(read(outside, "precious.txt")).toBe("keep me\n");
	});

	test("an edited registry cannot aim a removal at the repository", async () => {
		const wt = await create();
		const registry = path.join(worktreesRoot, "ws1", "index.json");
		writeFileSync(registry, readFileSync(registry, "utf8").replace(JSON.stringify(wt.path), JSON.stringify(repoRoot)));
		unwrap(await removeWorktree(target(wt)));
		expect(existsSync(path.join(repoRoot, "a.txt"))).toBe(true);
		expect(existsSync(wt.path)).toBe(false);
	});

	test("mergeWorktree refuses when the main repository switched away from baseBranch", async () => {
		const wt = await create("feature");
		commit(wt.path, "feat.txt", "hello\n");
		git(repoRoot, "checkout", "-b", "other-branch");

		const res = await mergeWorktree(target(wt));
		expect(res.ok).toBe(false);
		if (!res.ok) expect(res.reason).toContain("Switch the repository back");
	});
});
