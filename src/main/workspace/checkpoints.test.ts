import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { locateGit } from "../system/which.ts";
import {
	createCheckpoint,
	deleteCheckpoint,
	diffCheckpoint,
	formatCheckpointsReport,
	listCheckpoints,
	restoreCheckpoint,
	type CheckpointInfo,
	type CheckpointResult,
} from "./checkpoints.ts";

const gitBin = locateGit();
const WORKSPACE_ID = "ws-one";

let base = "";
let root = "";
let workspace = "";

function write(file: string, content: string | Buffer): void {
	const full = join(workspace, file);
	mkdirSync(join(full, ".."), { recursive: true });
	writeFileSync(full, content);
}

function read(file: string): string {
	return readFileSync(join(workspace, file), "utf8");
}

function exists(file: string): boolean {
	return existsSync(join(workspace, file));
}

function must<T>(result: CheckpointResult<T>): T {
	if (!result.ok) throw new Error(`expected ok, got: ${result.reason}`);
	return result.value;
}

function make(label: string, extra: {
		kind?: "auto" | "manual" | "pre-restore";
		agent?: string;
		chatId?: string;
		skipIfUnchanged?: boolean;
		maxCheckpoints?: number;
	} = {}) {
	return createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label, ...extra });
}

const cleanEnv: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1" };
for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete cleanEnv[key];

function shadowGit(args: string[], id = WORKSPACE_ID): string {
	return execFileSync(gitBin ?? "git", ["--git-dir", join(root, id, "shadow.git"), ...args], {
		encoding: "utf8",
		env: cleanEnv,
		windowsHide: true,
	});
}

function treeFiles(tree: string): string[] {
	return shadowGit(["ls-tree", "-r", "--name-only", tree]).split("\n").filter(Boolean);
}

function liveGit(cwd: string, args: string[]): string {
	return execFileSync(
		gitBin ?? "git",
		["-c", "user.name=Tester", "-c", "user.email=tester@example.test", "-c", "commit.gpgsign=false", ...args],
		{ cwd, encoding: "utf8", env: cleanEnv, windowsHide: true },
	);
}

/** Every file under `folder` with its size, mtime and content hash. */
function fingerprint(folder: string): string[] {
	const out: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				out.push(`dir ${relative(folder, full)}`);
				walk(full);
			} else {
				const stats = statSync(full);
				const hash = createHash("sha1").update(readFileSync(full)).digest("hex");
				out.push(`${relative(folder, full)} ${stats.size} ${stats.mtimeMs} ${hash}`);
			}
		}
	};
	walk(folder);
	return out.sort();
}

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "teezos-checkpoints-"));
	root = join(base, "store");
	workspace = join(base, "work space");
	mkdirSync(workspace, { recursive: true });
});

afterEach(() => {
	try {
		rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	} catch {
		// Transient Windows git.exe handle under full-suite concurrency; OS temp cleanup handles leftovers.
	}
});

describe.skipIf(!gitBin)("shadow checkpoints", { timeout: 25_000 }, () => {
	test("snapshots a plain folder and pins the tree under a ref", async () => {
		write("a.txt", "one\n");
		write("src/b.ts", "export const b = 1;\n");

		const info = must(await make("first", { agent: "claude", chatId: "chat-1" }));
		expect(info.tree).toMatch(/^[0-9a-f]{40}$/);
		expect(info).toMatchObject({ label: "first", kind: "manual", agent: "claude", chatId: "chat-1", workspaceId: WORKSPACE_ID });
		expect(treeFiles(info.tree)).toEqual(["a.txt", "src/b.ts"]);

		const refs = shadowGit(["for-each-ref", "--format=%(refname)"]).trim();
		expect(refs).toBe(`refs/checkpoints/${info.id}`);
		expect(shadowGit(["rev-parse", `refs/checkpoints/${info.id}^{tree}`]).trim()).toBe(info.tree);
		expect(existsSync(join(root, WORKSPACE_ID, "checkpoints.json"))).toBe(true);
		// Nothing but the files we wrote lives in the workspace.
		expect(readdirSync(workspace).sort()).toEqual(["a.txt", "src"]);
	});

	test("configures the shadow repository against line-ending changes", async () => {
		write("crlf.txt", "line one\r\nline two\r\n");
		const info = must(await make("crlf"));
		expect(shadowGit(["config", "core.autocrlf"]).trim()).toBe("false");
		expect(shadowGit(["config", "core.safecrlf"]).trim()).toBe("false");

		write("crlf.txt", "changed\n");
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }));
		expect(readFileSync(join(workspace, "crlf.txt")).toString("utf8")).toBe("line one\r\nline two\r\n");
	});

	test("writes the safe exclude list", async () => {
		write("a.txt", "x");
		must(await make("excludes"));
		const exclude = readFileSync(join(root, WORKSPACE_ID, "shadow.git", "info", "exclude"), "utf8");
		for (const line of [".git", ".git/", "node_modules/", "dist/", "out/", "release/", ".next/", ".nuxt/", ".turbo/", "target/", "__pycache__/", ".venv/", "venv/", "coverage/", "*.asar", "*.exe", "*.dll", "*.pdb", "*.zip", "*.7z", "*.tar.gz", "*.onnx", "*.gguf", "*.bin", "*.mp4", "*.mov"]) {
			expect(exclude.split("\n")).toContain(line);
		}
	});

	test("leaves a workspace's own .git completely untouched", async () => {
		liveGit(workspace, ["init", "--quiet"]);
		write("tracked.txt", "v1\n");
		liveGit(workspace, ["add", "tracked.txt"]);
		liveGit(workspace, ["commit", "--quiet", "-m", "first"]);
		write("tracked.txt", "v2\n");
		write("new.txt", "fresh\n");

		const before = fingerprint(join(workspace, ".git"));
		const rootArgs = { checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace };

		const one = must(await make("with a repo"));
		expect(treeFiles(one.tree)).toEqual(["new.txt", "tracked.txt"]);
		write("tracked.txt", "v3\n");
		must(await diffCheckpoint({ ...rootArgs, checkpointId: one.id }));
		must(await restoreCheckpoint({ ...rootArgs, checkpointId: one.id }));
		await listCheckpoints({ ...rootArgs });
		must(await deleteCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, checkpointId: one.id }));

		expect(fingerprint(join(workspace, ".git"))).toEqual(before);
		expect(existsSync(join(workspace, ".git", "index.lock"))).toBe(false);
		expect(read("tracked.txt")).toBe("v2\n");
	});

	test("works the same in a plain folder and in a repository", async () => {
		const plain = join(base, "plain");
		const repo = join(base, "repo");
		for (const folder of [plain, repo]) {
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "f.txt"), "same\n");
		}
		liveGit(repo, ["init", "--quiet"]);
		const a = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: "plain", workspacePath: plain, label: "p" }));
		const b = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: "repo", workspacePath: repo, label: "r" }));
		expect(a.tree).toBe(b.tree);
	});

	test("keeps ignored folders and big binaries out, and never touches node_modules on rollback", async () => {
		write("keep.txt", "keep\n");
		write("node_modules/pkg/index.js", "module.exports = 1;\n");
		write("dist/bundle.js", "built\n");
		write("tool.exe", "binary");
		write("data.bin", "binary");

		const info = must(await make("ignored"));
		expect(treeFiles(info.tree)).toEqual(["keep.txt"]);

		write("keep.txt", "edited\n");
		write("node_modules/pkg/index.js", "module.exports = 2;\n");
		write("node_modules/pkg/extra.js", "extra\n");
		const modulesBefore = fingerprint(join(workspace, "node_modules"));
		write("dist/bundle.js", "rebuilt\n");

		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }));
		expect(read("keep.txt")).toBe("keep\n");
		expect(fingerprint(join(workspace, "node_modules"))).toEqual(modulesBefore);
		expect(read("dist/bundle.js")).toBe("rebuilt\n");
		expect(exists("tool.exe")).toBe(true);
	});

	test("honours the workspace's own .gitignore", async () => {
		write(".gitignore", "secrets.env\n");
		write("secrets.env", "TOKEN=1\n");
		write("a.txt", "a");
		const info = must(await make("gitignore"));
		expect(treeFiles(info.tree)).toEqual([".gitignore", "a.txt"]);
	});

	test("keeps untracked files over 2 MB out of the shadow repository", async () => {
		write("small.txt", "small\n");
		write("assets/huge.dat", Buffer.alloc(3 * 1024 * 1024, 7));
		write("assets/note.txt", "note\n");

		const info = must(await make("big"));
		expect(treeFiles(info.tree)).toEqual(["assets/note.txt", "small.txt"]);
		const exclude = readFileSync(join(root, WORKSPACE_ID, "shadow.git", "info", "exclude"), "utf8");
		expect(exclude).toContain("/assets/huge.dat");

		// A second checkpoint still skips it, and a rollback leaves it alone.
		write("small.txt", "changed\n");
		const second = must(await make("big again"));
		expect(treeFiles(second.tree)).toEqual(["assets/note.txt", "small.txt"]);
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }));
		expect(statSync(join(workspace, "assets", "huge.dat")).size).toBe(3 * 1024 * 1024);
		expect(read("small.txt")).toBe("small\n");
	});

	test("drops a tracked file from later checkpoints once it grows past 2 MB", async () => {
		write("grow.dat", "tiny\n");
		write("other.txt", "o\n");
		const first = must(await make("small"));
		expect(treeFiles(first.tree)).toContain("grow.dat");

		write("grow.dat", Buffer.alloc(3 * 1024 * 1024, 1));
		const second = must(await make("grown"));
		expect(treeFiles(second.tree)).toEqual(["other.txt"]);
	});

	test("skipIfUnchanged reuses the newest checkpoint", async () => {
		write("a.txt", "a");
		const first = must(await make("one", { skipIfUnchanged: true }));
		const again = must(await make("two", { skipIfUnchanged: true }));
		expect(again.id).toBe(first.id);
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).toHaveLength(1);

		const forced = must(await make("three"));
		expect(forced.id).not.toBe(first.id);
		expect(forced.tree).toBe(first.tree);

		write("a.txt", "b");
		const changed = must(await make("four", { skipIfUnchanged: true }));
		expect(changed.id).not.toBe(forced.id);
	});

	test("prunes the oldest checkpoints and their refs past the limit", async () => {
		const ids: string[] = [];
		for (let i = 0; i < 5; i += 1) {
			write("n.txt", `${i}\n`);
			ids.push(must(await make(`cp ${i}`, { maxCheckpoints: 3 })).id);
		}
		const list = await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID });
		expect(list.map((entry) => entry.label)).toEqual(["cp 4", "cp 3", "cp 2"]);
		const refs = shadowGit(["for-each-ref", "--format=%(refname)"]).trim().split("\n").sort();
		expect(refs).toEqual(ids.slice(2).map((id) => `refs/checkpoints/${id}`).sort());
	});

	test("lists newest first and counts files that differ from the live tree", async () => {
		write("a.txt", "a1");
		write("b.txt", "b1");
		const one = must(await make("one"));
		write("a.txt", "a2");
		const two = must(await make("two"));
		write("c.txt", "c");
		rmSync(join(workspace, "b.txt"));

		const plain = await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID });
		expect(plain.map((entry) => entry.id)).toEqual([two.id, one.id]);

		const live = await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace });
		expect(live.map((entry) => entry.id)).toEqual([two.id, one.id]);
		expect(live.find((entry) => entry.id === two.id)?.filesChanged).toBe(2); // b deleted, c added
		expect(live.find((entry) => entry.id === one.id)?.filesChanged).toBe(3); // a, b, c
	});

	test("listing an unknown workspace is empty and an unsafe id is refused", async () => {
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: "nothing-here" })).toEqual([]);
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: "../escape" })).toEqual([]);
		const refused = await createCheckpoint({ checkpointsRoot: root, workspaceId: "..\\evil", workspacePath: workspace, label: "x" });
		expect(refused.ok).toBe(false);
		const missing = await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: join(base, "nope"), label: "x" });
		expect(missing.ok).toBe(false);
		expect(existsSync(join(base, "escape"))).toBe(false);
	});

	test("diff reports added, modified and deleted files with a stat and patch", async () => {
		write("keep.txt", "same\n");
		write("mod.txt", "old\n");
		write("gone.txt", "bye\n");
		const info = must(await make("base"));

		write("mod.txt", "new\n");
		rmSync(join(workspace, "gone.txt"));
		write("sub/added.txt", "hello\n");

		const diff = must(
			await diffCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }),
		);
		expect([...diff.files].sort((x, y) => x.path.localeCompare(y.path))).toEqual([
			{ path: "gone.txt", status: "D" },
			{ path: "mod.txt", status: "M" },
			{ path: "sub/added.txt", status: "A" },
		]);
		expect(diff.checkpoint.id).toBe(info.id);
		expect(diff.stat).toContain("mod.txt");
		expect(diff.patch).toContain("-old");
		expect(diff.patch).toContain("+new");
		expect(diff.patch).toContain("+hello");
		expect(diff.truncated).toBe(false);
	});

	test("diff of an unchanged workspace is empty and diff caps the patch", async () => {
		write("big.txt", "x\n");
		const info = must(await make("base"));
		const args = { checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id };
		const same = must(await diffCheckpoint(args));
		expect(same).toMatchObject({ files: [], stat: "", patch: "", truncated: false });

		write("big.txt", Array.from({ length: 4000 }, (_, i) => `line ${i}`).join("\n"));
		const capped = must(await diffCheckpoint({ ...args, maxPatchBytes: 500 }));
		expect(Buffer.byteLength(capped.patch)).toBeLessThanOrEqual(500);
		expect(capped.truncated).toBe(true);
		expect(capped.files).toEqual([{ path: "big.txt", status: "M" }]);
		// The default cap (24,000 bytes) also trims this ~40 KB patch; a roomy cap does not.
		expect(must(await diffCheckpoint(args)).truncated).toBe(true);
		expect(must(await diffCheckpoint({ ...args, maxPatchBytes: 1_000_000 })).truncated).toBe(false);
	});

	test("diff fails cleanly for an unknown checkpoint", async () => {
		write("a.txt", "a");
		must(await make("x"));
		const result = await diffCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: "nope" });
		expect(result.ok).toBe(false);
	});

	test("rollback restores, removes new files and prunes emptied folders", async () => {
		write("keep.txt", "keep\n");
		write("mod.txt", "old\n");
		write("lib/gone.txt", "was here\n");
		const info = must(await make("good state"));

		write("mod.txt", "new\n");
		rmSync(join(workspace, "lib", "gone.txt"));
		write("fresh/deep/new.txt", "new file\n");
		write("keep.txt", "keep\n");

		const result = must(
			await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }),
		);
		expect(result.restoredFiles).toBe(2); // mod.txt and lib/gone.txt
		expect(result.removedFiles).toBe(1); // fresh/deep/new.txt
		expect(read("mod.txt")).toBe("old\n");
		expect(read("lib/gone.txt")).toBe("was here\n");
		expect(exists("fresh")).toBe(false);
		expect(read("keep.txt")).toBe("keep\n");

		expect(result.safetyCheckpoint).not.toBeNull();
		expect(result.safetyCheckpoint?.kind).toBe("pre-restore");
		expect(result.safetyCheckpoint?.label).toBe("Before rollback: good state");
	});

	test("a rollback can itself be undone through its safety checkpoint", async () => {
		write("f.txt", "v1\n");
		const first = must(await make("v1"));
		write("f.txt", "v2\n");
		write("extra.txt", "extra\n");

		const args = { checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace };
		const back = must(await restoreCheckpoint({ ...args, checkpointId: first.id }));
		expect(read("f.txt")).toBe("v1\n");
		expect(exists("extra.txt")).toBe(false);

		const safety = back.safetyCheckpoint as CheckpointInfo;
		const undone = must(await restoreCheckpoint({ ...args, checkpointId: safety.id }));
		expect(undone.safetyCheckpoint).not.toBeNull();
		expect(read("f.txt")).toBe("v2\n");
		expect(read("extra.txt")).toBe("extra\n");
	});

	test("rolling back to the current state creates no safety checkpoint", async () => {
		write("f.txt", "v1\n");
		const first = must(await make("v1"));
		const result = must(
			await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: first.id }),
		);
		expect(result).toEqual({ safetyCheckpoint: null, restoredFiles: 0, removedFiles: 0 });
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).toHaveLength(1);
	});

	test("rollback refuses an unknown checkpoint and leaves files alone", async () => {
		write("f.txt", "v1\n");
		must(await make("v1"));
		write("f.txt", "v2\n");
		const result = await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: "missing" });
		expect(result.ok).toBe(false);
		expect(read("f.txt")).toBe("v2\n");
	});

	test("rollback never touches a workspace's own .git", async () => {
		liveGit(workspace, ["init", "--quiet"]);
		write("a.txt", "a\n");
		liveGit(workspace, ["add", "a.txt"]);
		liveGit(workspace, ["commit", "--quiet", "-m", "c1"]);
		const info = must(await make("repo state"));
		write("a.txt", "changed\n");
		write("added.txt", "added\n");
		const before = fingerprint(join(workspace, ".git"));
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }));
		expect(fingerprint(join(workspace, ".git"))).toEqual(before);
		expect(read("a.txt")).toBe("a\n");
		expect(exists("added.txt")).toBe(false);
		// The real repository still agrees the tree is clean.
		expect(liveGit(workspace, ["status", "--porcelain"]).trim()).toBe("");
	});

	test("deleting a checkpoint removes its ref and record", async () => {
		write("a.txt", "a");
		const one = must(await make("one"));
		write("a.txt", "b");
		const two = must(await make("two"));

		must(await deleteCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, checkpointId: one.id }));
		expect((await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).map((entry) => entry.id)).toEqual([two.id]);
		expect(shadowGit(["for-each-ref", "--format=%(refname)"]).trim()).toBe(`refs/checkpoints/${two.id}`);

		const again = await deleteCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, checkpointId: one.id });
		expect(again.ok).toBe(false);
	});

	test("concurrent checkpoints in one workspace never race on the index lock", async () => {
		write("a.txt", "a");
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, i) => make(`parallel ${i}`)),
		);
		const infos = results.map((result) => must(result));
		expect(new Set(infos.map((info) => info.id)).size).toBe(8);
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).toHaveLength(8);
		expect(existsSync(join(root, WORKSPACE_ID, "shadow.git", "index.lock"))).toBe(false);
	});

	test("workspaces are isolated from each other", async () => {
		const other = join(base, "other");
		mkdirSync(other);
		writeFileSync(join(other, "o.txt"), "o");
		write("a.txt", "a");
		must(await make("mine"));
		must(await createCheckpoint({ checkpointsRoot: root, workspaceId: "ws-two", workspacePath: other, label: "theirs" }));
		expect((await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).map((entry) => entry.label)).toEqual(["mine"]);
		expect((await listCheckpoints({ checkpointsRoot: root, workspaceId: "ws-two" })).map((entry) => entry.label)).toEqual(["theirs"]);
	});

	test("a checkpoints folder inside the workspace does not snapshot itself", async () => {
		root = join(workspace, ".teezos-store");
		write("a.txt", "a");
		const first = must(await make("one"));
		write("a.txt", "b");
		const second = must(await make("two"));
		expect(treeFiles(first.tree)).toEqual(["a.txt"]);
		expect(treeFiles(second.tree)).toEqual(["a.txt"]);
	});

	test("survives a corrupt metadata file", async () => {
		write("a.txt", "a");
		must(await make("one"));
		writeFileSync(join(root, WORKSPACE_ID, "checkpoints.json"), "{ not json");
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).toEqual([]);
		const next = must(await make("two"));
		expect(await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID })).toEqual([
			expect.objectContaining({ id: next.id }),
		]);
	});

	test("handles paths with spaces and non-ASCII names", async () => {
		write("my notes/caf\u00e9 plan.txt", "latte\n");
		const info = must(await make("names"));
		rmSync(join(workspace, "my notes"), { recursive: true });
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: info.id }));
		expect(read("my notes/caf\u00e9 plan.txt")).toBe("latte\n");
	});

	test("refuses to overwrite a file on disk that grew past 2 MB or became gitignored", async () => {
		write("data.txt", "small-v1\n");
		const cp1 = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Small" }));

		const big = Buffer.alloc(2.5 * 1024 * 1024, 0x61);
		write("data.txt", big);
		const attempt = await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: cp1.id });
		expect(attempt.ok).toBe(false);
		expect(statSync(join(workspace, "data.txt")).size).toBe(big.length);
	});

	test("restoring a pre-restore safety checkpoint still saves a new safety backup first", async () => {
		write("note.txt", "v1\n");
		const cp1 = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "v1" }));
		write("note.txt", "v2\n");
		const r1 = must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: cp1.id }));
		expect(r1.safetyCheckpoint).not.toBeNull();

		// User edits to v3 after the first rollback, then restores the pre-restore safety checkpoint (v2).
		write("note.txt", "v3-precious\n");
		const r2 = must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: r1.safetyCheckpoint!.id }));
		expect(read("note.txt")).toBe("v2\n");
		expect(r2.safetyCheckpoint).not.toBeNull();

		// v3-precious is recoverable from r2's safety checkpoint!
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: r2.safetyCheckpoint!.id }));
		expect(read("note.txt")).toBe("v3-precious\n");
	});

	test("excludes junctions during staging and refuses rollback across a junction", async () => {
		const outside = join(base, "outside-secret");
		mkdirSync(outside, { recursive: true });
		writeFileSync(join(outside, "secret.txt"), "outside-original\n", "utf8");

		// 1. Junction present at snapshot time is excluded from the checkpoint store.
		symlinkSync(outside, join(workspace, "linked-out"), "junction");
		write("local.txt", "v1\n");
		const cp1 = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "With junction" }));
		writeFileSync(join(outside, "secret.txt"), "outside-updated\n", "utf8");
		write("local.txt", "v2\n");
		must(await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: cp1.id }));
		expect(read("local.txt")).toBe("v1\n");
		expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("outside-updated\n");

		// 2. Real folder replaced by a junction later refuses rollback without writing outside.
		write("sub/secret.txt", "inside-v1\n");
		const cp2 = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Real folder" }));
		rmSync(join(workspace, "sub"), { recursive: true, force: true });
		symlinkSync(outside, join(workspace, "sub"), "junction");
		const blocked = await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: cp2.id });
		expect(blocked.ok).toBe(false);
		expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("outside-updated\n");
	});

	test("refuses rollback when a former file path is now a directory on disk", async () => {
		write("app", "was-a-file\n");
		const cp1 = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "File" }));
		rmSync(join(workspace, "app"));
		write("app/node_modules/pkg/index.js", "keep-installed\n");

		const blocked = await restoreCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, checkpointId: cp1.id });
		expect(blocked.ok).toBe(false);
		expect(read("app/node_modules/pkg/index.js")).toBe("keep-installed\n");
	});

	test("evicts auto checkpoints before manual ones when pruning", async () => {
		write("a.txt", "1\n");
		const manual = must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Milestone", kind: "manual", maxCheckpoints: 3 }));
		write("a.txt", "2\n");
		must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Auto 1", kind: "auto", maxCheckpoints: 3 }));
		write("a.txt", "3\n");
		must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Auto 2", kind: "auto", maxCheckpoints: 3 }));
		write("a.txt", "4\n");
		must(await createCheckpoint({ checkpointsRoot: root, workspaceId: WORKSPACE_ID, workspacePath: workspace, label: "Auto 3", kind: "auto", maxCheckpoints: 3 }));

		const list = await listCheckpoints({ checkpointsRoot: root, workspaceId: WORKSPACE_ID });
		expect(list.some((c) => c.id === manual.id)).toBe(true);
		expect(list).toHaveLength(3);
	});
});

describe("formatCheckpointsReport", () => {
	const sample: CheckpointInfo = {
		id: "cp-abc",
		workspaceId: "w",
		tree: "0".repeat(40),
		label: "Before refactor",
		kind: "auto",
		agent: "claude",
		createdAt: Date.UTC(2026, 0, 2, 3, 4),
		filesChanged: 3,
	};

	test("says so when there is nothing", () => {
		expect(formatCheckpointsReport([])).toBe("No checkpoints yet.");
	});

	test("lists id, time, kind, label, size and agent", () => {
		const report = formatCheckpointsReport([sample, { ...sample, id: "cp-def", label: "Second", filesChanged: 1 }]);
		expect(report).toContain("Checkpoints (2)");
		expect(report).toContain("cp-abc");
		expect(report).toContain("2026-01-02 03:04 UTC");
		expect(report).toContain("[auto]");
		expect(report).toContain("Before refactor");
		expect(report).toContain("(3 files)");
		expect(report).toContain("(1 file)");
		expect(report).toContain("by claude");
	});
});

describe("source hygiene", () => {
	test("the engine has no em-dashes, any casts or personal paths", () => {
		const source = readFileSync(join(__dirname, "checkpoints.ts"), "utf8");
		expect(source).not.toContain("\u2014");
		expect(source).not.toMatch(/\bas any\b|<any>|: any\b/);
		expect(source).not.toMatch(/[A-Za-z]:\\Users\\/);
	});
});
