import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { locateGit } from "../system/which.ts";
import { SAFE_GIT } from "./git.ts";
import { resolveInside, resolveInsideReal, toRelative } from "./guard.ts";

/**
 * Workspace checkpoints: a shadow Git repository per workspace.
 *
 * Every workspace gets its own bare repository under the checkpoints root,
 * driven with `--git-dir <shadow> --work-tree <workspace>`. The workspace's
 * own `.git/` is never read for state, never written, never locked: it is
 * excluded from the shadow index, and checkpoints behave the same whether the
 * workspace is a repository or a plain folder.
 *
 * A checkpoint is a tree (the whole working tree, minus junk and big
 * binaries) pinned by a commit under `refs/checkpoints/<id>`, so `git gc`
 * never collects it. Rolling back writes only the files that differ from the
 * live tree and deletes only files the shadow index knows about, so ignored
 * folders such as `node_modules/` are never touched.
 */

export type CheckpointKind = "auto" | "manual" | "pre-restore";

export type CheckpointInfo = {
	readonly id: string;
	readonly workspaceId: string;
	/** The 40-hex tree object that holds the workspace at this moment. */
	readonly tree: string;
	readonly label: string;
	readonly kind: CheckpointKind;
	readonly agent?: string;
	readonly chatId?: string;
	readonly createdAt: number;
	/**
	 * From `createCheckpoint`: files that differ from the previous checkpoint.
	 * From `listCheckpoints` with a `workspacePath`: files that differ from the
	 * live working tree right now.
	 */
	readonly filesChanged?: number;
};

export type CheckpointDiff = {
	readonly checkpoint: CheckpointInfo;
	readonly files: readonly { readonly path: string; readonly status: "A" | "M" | "D" }[];
	readonly stat: string;
	readonly patch: string;
	readonly truncated: boolean;
};

export type CheckpointResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly reason: string };

/** Untracked files above this size are kept out of the shadow repository. */
const MAX_TRACKED_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_CHECKPOINTS = 30;
const DEFAULT_MAX_PATCH_BYTES = 24_000;
const GIT_TIMEOUT_MS = 5 * 60_000;
const BIG_BUFFER = 256 * 1024 * 1024;

const STATIC_EXCLUDES: readonly string[] = [
	".git",
	".git/",
	"node_modules/",
	"dist/",
	"out/",
	"release/",
	".next/",
	".nuxt/",
	".turbo/",
	"target/",
	"__pycache__/",
	".venv/",
	"venv/",
	"coverage/",
	"*.asar",
	"*.exe",
	"*.dll",
	"*.pdb",
	"*.zip",
	"*.7z",
	"*.tar.gz",
	"*.onnx",
	"*.gguf",
	"*.bin",
	"*.mp4",
	"*.mov",
];

const DYNAMIC_HEADER = "# teezos: large files kept out of checkpoints (managed automatically, do not edit below)";
const ROOT_HEADER = "# teezos: the checkpoints folder itself";

const SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** Safe as a single folder name on every platform we ship on. */
const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RESERVED_NAME_PATTERN = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

const STRIPPED_ENV = new Set([
	"GIT_DIR",
	"GIT_WORK_TREE",
	"GIT_INDEX_FILE",
	"GIT_OBJECT_DIRECTORY",
	"GIT_COMMON_DIR",
	"GIT_NAMESPACE",
	"GIT_PREFIX",
	"GIT_ALTERNATE_OBJECT_DIRECTORIES",
	"GIT_CONFIG_PARAMETERS",
	"GIT_CONFIG_COUNT",
]);

/** The environment every shadow git call runs in. */
function cleanGitEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) {
		const upper = key.toUpperCase();
		if (STRIPPED_ENV.has(upper) || upper.startsWith("GIT_CONFIG_KEY_") || upper.startsWith("GIT_CONFIG_VALUE_")) {
			continue;
		}
		env[key] = value;
	}
	env["GIT_AUTHOR_NAME"] = "TeezOS";
	env["GIT_AUTHOR_EMAIL"] = "checkpoints@teezos.local";
	env["GIT_COMMITTER_NAME"] = "TeezOS";
	env["GIT_COMMITTER_EMAIL"] = "checkpoints@teezos.local";
	// A user's global or system config can carry filters (LFS), signing or
	// credential helpers that have no business running on a shadow snapshot.
	env["GIT_CONFIG_NOSYSTEM"] = "1";
	env["GIT_CONFIG_GLOBAL"] = process.platform === "win32" ? "NUL" : "/dev/null";
	env["GIT_ATTR_NOSYSTEM"] = "1";
	env["GIT_TERMINAL_PROMPT"] = "0";
	return env;
}

// ---------------------------------------------------------------------------
// Running git
// ---------------------------------------------------------------------------

type GitRun = {
	readonly ok: boolean;
	readonly stdout: string;
	readonly stderr: string;
	/** The output hit `maxBuffer`; `stdout` holds what arrived before that. */
	readonly overflow: boolean;
};

type RunOptions = {
	readonly maxBuffer?: number;
	readonly input?: string;
};

function runBinary(gitBin: string, cwd: string, args: readonly string[], options: RunOptions = {}): Promise<GitRun> {
	return new Promise((resolve) => {
		const child = execFile(
			gitBin,
			[...args],
			{
				cwd,
				env: cleanGitEnv(),
				windowsHide: true,
				encoding: "utf8",
				maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
				timeout: GIT_TIMEOUT_MS,
			},
			(error, stdout, stderr) => {
				const code = (error as NodeJS.ErrnoException | null)?.code;
				resolve({
					ok: error === null,
					stdout: typeof stdout === "string" ? stdout : "",
					stderr: typeof stderr === "string" ? stderr : "",
					overflow: code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
				});
			},
		);
		if (options.input !== undefined) {
			child.stdin?.on("error", () => undefined);
			child.stdin?.end(options.input);
		}
	});
}

type Ctx = {
	readonly gitBin: string;
	readonly checkpointsRoot: string;
	readonly workspaceId: string;
	/** Null for operations that only touch the shadow repository (delete). */
	readonly workspacePath: string | null;
	readonly dir: string;
	readonly shadowDir: string;
	readonly metaFile: string;
	readonly queueKey: string;
};

type WorkCtx = Ctx & { readonly workspacePath: string };

function git(ctx: Ctx, args: readonly string[], options: RunOptions = {}): Promise<GitRun> {
	const tree = ctx.workspacePath === null ? [] : ["--work-tree", ctx.workspacePath];
	return runBinary(
		ctx.gitBin,
		ctx.workspacePath ?? ctx.dir,
		["--git-dir", ctx.shadowDir, ...tree, ...SAFE_GIT, ...args],
		options,
	);
}

function fail<T = never>(reason: string): CheckpointResult<T> {
	return { ok: false, reason };
}

function succeed<T>(value: T): CheckpointResult<T> {
	return { ok: true, value };
}

function gitReason(action: string, run: GitRun): string {
	const detail = run.stderr.trim().split(/\r?\n/).slice(0, 4).join(" ");
	return detail ? `${action}: ${detail}` : `${action}.`;
}

function errorReason(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Context, validation, serialisation
// ---------------------------------------------------------------------------

function isDirectory(folder: string): boolean {
	try {
		return statSync(folder).isDirectory();
	} catch {
		return false;
	}
}

function makeCtx(
	checkpointsRoot: string,
	workspaceId: string,
	workspacePath: string | null,
	needGit: boolean,
): CheckpointResult<Ctx> {
	if (typeof checkpointsRoot !== "string" || !path.isAbsolute(checkpointsRoot)) {
		return fail("The checkpoints folder must be an absolute path.");
	}
	if (
		typeof workspaceId !== "string" ||
		!WORKSPACE_ID_PATTERN.test(workspaceId) ||
		workspaceId.endsWith(".") ||
		RESERVED_NAME_PATTERN.test(workspaceId)
	) {
		return fail("The workspace id is not a safe folder name.");
	}
	let resolvedWorkspace: string | null = null;
	if (workspacePath !== null) {
		if (typeof workspacePath !== "string" || !path.isAbsolute(workspacePath)) {
			return fail("The workspace path must be an absolute path.");
		}
		if (!isDirectory(workspacePath)) return fail("The workspace folder does not exist.");
		resolvedWorkspace = path.resolve(workspacePath);
	}
	let gitBin = "";
	if (needGit) {
		const found = locateGit();
		if (!found) return fail("Git is not installed, so checkpoints are unavailable.");
		gitBin = found;
	}
	const root = path.resolve(checkpointsRoot);
	const dir = path.join(root, workspaceId);
	const key = process.platform === "win32" ? dir.toLowerCase() : dir;
	return succeed({
		gitBin,
		checkpointsRoot: root,
		workspaceId,
		workspacePath: resolvedWorkspace,
		dir,
		shadowDir: path.join(dir, "shadow.git"),
		metaFile: path.join(dir, "checkpoints.json"),
		queueKey: key,
	});
}

function requireWork(ctx: Ctx): CheckpointResult<WorkCtx> {
	if (ctx.workspacePath === null) return fail("A workspace folder is required.");
	return succeed({ ...ctx, workspacePath: ctx.workspacePath });
}

const queues = new Map<string, Promise<unknown>>();

/** One operation at a time per workspace: nobody races on `shadow.git/index.lock`. */
function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
	const previous = queues.get(key) ?? Promise.resolve();
	const run = previous.then(task);
	const tail = run.then(
		() => undefined,
		() => undefined,
	);
	queues.set(key, tail);
	void tail.then(() => {
		if (queues.get(key) === tail) queues.delete(key);
	});
	return run;
}

async function guarded<T>(task: () => Promise<CheckpointResult<T>>): Promise<CheckpointResult<T>> {
	try {
		return await task();
	} catch (error) {
		return fail(errorReason(error));
	}
}

// ---------------------------------------------------------------------------
// Metadata (checkpoints.json, oldest first)
// ---------------------------------------------------------------------------

function parseInfo(value: unknown, workspaceId: string): CheckpointInfo | null {
	if (typeof value !== "object" || value === null) return null;
	const raw = value as Record<string, unknown>;
	const id = raw["id"];
	const tree = raw["tree"];
	const label = raw["label"];
	const kind = raw["kind"];
	const createdAt = raw["createdAt"];
	if (typeof id !== "string" || id.length === 0) return null;
	if (typeof tree !== "string" || !SHA_PATTERN.test(tree)) return null;
	if (typeof label !== "string") return null;
	if (kind !== "auto" && kind !== "manual" && kind !== "pre-restore") return null;
	if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null;
	const agent = raw["agent"];
	const chatId = raw["chatId"];
	const filesChanged = raw["filesChanged"];
	return {
		id,
		workspaceId,
		tree,
		label,
		kind,
		createdAt,
		...(typeof agent === "string" && agent ? { agent } : {}),
		...(typeof chatId === "string" && chatId ? { chatId } : {}),
		...(typeof filesChanged === "number" && Number.isFinite(filesChanged) ? { filesChanged } : {}),
	};
}

async function readMeta(ctx: Ctx): Promise<CheckpointInfo[]> {
	let text: string;
	try {
		text = await readFile(ctx.metaFile, "utf8");
	} catch {
		return [];
	}
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return [];
	}
	const list: unknown =
		Array.isArray(data) ? data : typeof data === "object" && data !== null ? (data as Record<string, unknown>)["checkpoints"] : null;
	if (!Array.isArray(list)) return [];
	const out: CheckpointInfo[] = [];
	for (const entry of list) {
		const info = parseInfo(entry, ctx.workspaceId);
		if (info) out.push(info);
	}
	return out;
}

async function writeMeta(ctx: Ctx, list: readonly CheckpointInfo[]): Promise<void> {
	await mkdir(ctx.dir, { recursive: true });
	const body = JSON.stringify({ version: 1, checkpoints: list }, null, "\t");
	const temp = `${ctx.metaFile}.${randomBytes(4).toString("hex")}.tmp`;
	try {
		await writeFile(temp, body, "utf8");
		await rename(temp, ctx.metaFile);
	} catch {
		await rm(temp, { force: true }).catch(() => undefined);
		await writeFile(ctx.metaFile, body, "utf8");
	}
}

// ---------------------------------------------------------------------------
// The shadow repository
// ---------------------------------------------------------------------------

/** `.gitignore` syntax for one literal, root-anchored path. */
function escapeIgnorePath(relative: string): string {
	const escaped = relative
		.replace(/[\\*?[\]]/g, "\\$&")
		.replace(/ +$/, (spaces) => spaces.replace(/ /g, "\\ "));
	return `/${escaped}`;
}

function unescapeIgnorePath(line: string): string {
	return line.slice(1).replace(/\\(.)/g, "$1");
}

function parseDynamicExcludes(text: string): string[] {
	const lines = text.split(/\r?\n/);
	const start = lines.indexOf(DYNAMIC_HEADER);
	if (start === -1) return [];
	const out: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (!line || line.startsWith("#") || !line.startsWith("/")) continue;
		out.push(unescapeIgnorePath(line));
	}
	return out;
}

function excludeFile(ctx: Ctx): string {
	return path.join(ctx.shadowDir, "info", "exclude");
}

async function readDynamicExcludes(ctx: Ctx): Promise<string[]> {
	try {
		return parseDynamicExcludes(await readFile(excludeFile(ctx), "utf8"));
	} catch {
		return [];
	}
}

async function writeExcludes(ctx: WorkCtx, dynamic: readonly string[]): Promise<void> {
	const lines: string[] = [...STATIC_EXCLUDES];
	// A checkpoints folder inside the workspace would snapshot itself.
	const inside = toRelative(ctx.workspacePath, ctx.checkpointsRoot);
	if (inside) {
		lines.push(ROOT_HEADER, `${escapeIgnorePath(inside)}/`);
	}
	lines.push(DYNAMIC_HEADER, ...dynamic.map(escapeIgnorePath));
	const body = `${lines.join("\n")}\n`;

	const file = excludeFile(ctx);
	let current = "";
	try {
		current = await readFile(file, "utf8");
	} catch {
		current = "";
	}
	if (current === body) return;
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, body, "utf8");
}

/** Creates the bare repository on first use and keeps its settings and excludes in place. */
async function ensureShadow(ctx: WorkCtx): Promise<CheckpointResult<void>> {
	await mkdir(ctx.dir, { recursive: true });
	if (!existsSync(path.join(ctx.shadowDir, "HEAD"))) {
		// Empty template: no sample hooks copied into the shadow repository.
		const init = await runBinary(ctx.gitBin, ctx.dir, ["init", "--bare", "--quiet", "--template=", ctx.shadowDir]);
		if (!init.ok) return fail(gitReason("Could not create the checkpoint store", init));
	}

	let config = "";
	try {
		config = await readFile(path.join(ctx.shadowDir, "config"), "utf8");
	} catch {
		config = "";
	}
	if (!/safecrlf/i.test(config)) {
		const settings: readonly (readonly [string, string])[] = [
			["core.autocrlf", "false"],
			["core.safecrlf", "false"],
			["core.longpaths", "true"],
			["gc.autoDetach", "false"],
		];
		for (const [key, value] of settings) {
			const set = await git(ctx, ["config", key, value]);
			if (!set.ok) return fail(gitReason("Could not configure the checkpoint store", set));
		}
	}

	await writeExcludes(ctx, await readDynamicExcludes(ctx));
	return succeed(undefined);
}

const SKIP_WALK_DIRS = new Set([
	".git",
	"node_modules",
	"dist",
	"out",
	"release",
	".next",
	".nuxt",
	".turbo",
	"target",
	"__pycache__",
	".venv",
	"venv",
	"coverage",
]);

/** Finds symlinks and Windows junctions inside the workspace so `git add` never follows them out. */
async function findWorkspaceLinks(workspacePath: string): Promise<string[]> {
	const links: string[] = [];
	const walk = async (relDir: string, depth: number): Promise<void> => {
		if (depth > 16 || links.length >= 500) return;
		const fullDir = relDir ? path.join(workspacePath, relDir) : workspacePath;
		let entries;
		try {
			entries = await readdir(fullDir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (/[\r\n]/.test(entry.name)) continue;
			const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
			if (SKIP_WALK_DIRS.has(entry.name)) continue;
			let stats;
			try {
				stats = await lstat(path.join(workspacePath, rel));
			} catch {
				continue;
			}
			if (stats.isSymbolicLink()) {
				links.push(rel);
				continue;
			}
			if (stats.isDirectory()) {
				await walk(rel, depth + 1);
			}
		}
	};
	await walk("", 0);
	return links;
}

/** True when `relative` or any existing parent directory along it is a symlink or junction. */
async function hasLinkedSegment(workspacePath: string, relative: string): Promise<boolean> {
	const parts = relative.split(/[\\/]+/).filter(Boolean);
	let current = workspacePath;
	for (const part of parts) {
		current = path.join(current, part);
		try {
			const stats = await lstat(current);
			if (stats.isSymbolicLink()) return true;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
			return true;
		}
	}
	return false;
}

/**
 * Keeps big binaries and symlinks/junctions out of the shadow repository.
 *
 * Untracked files over the limit and linked paths are added to the dynamic
 * exclude section. A tracked file that grew past the limit (or turned into a
 * link) is dropped from the shadow index too.
 */
async function guardLargeFiles(ctx: WorkCtx): Promise<CheckpointResult<void>> {
	const linked = await findWorkspaceLinks(ctx.workspacePath);
	const status = await git(ctx, ["status", "--porcelain=v1", "-z", "-uall", "--no-renames"], {
		maxBuffer: BIG_BUFFER,
	});
	if (!status.ok) return fail(gitReason("Could not scan the workspace", status));

	const fresh = new Set<string>(linked);
	const tracked = new Set<string>();
	for (const relLink of linked) {
		tracked.add(relLink);
	}
	for (const record of status.stdout.split("\0")) {
		if (record.length < 4) continue;
		const index = record[0] ?? " ";
		const worktree = record[1] ?? " ";
		const relative = record.slice(3);
		if (relative.endsWith("/")) continue; // an embedded repository, not a file
		if (/[\r\n]/.test(relative)) continue; // cannot be written as an ignore pattern
		const untracked = index === "?";
		if (!untracked && (worktree === " " || worktree === "D")) continue;
		try {
			const stats = await lstat(path.join(ctx.workspacePath, relative));
			if (stats.isSymbolicLink()) {
				fresh.add(relative);
				if (!untracked) tracked.add(relative);
				continue;
			}
			if (!stats.isFile() || stats.size <= MAX_TRACKED_FILE_BYTES) continue;
		} catch {
			continue;
		}
		fresh.add(relative);
		if (!untracked) tracked.add(relative);
	}

	const keep = new Set<string>();
	for (const relative of await readDynamicExcludes(ctx)) {
		try {
			const stats = await lstat(path.join(ctx.workspacePath, relative));
			if (stats.isSymbolicLink() || (stats.isFile() && stats.size > MAX_TRACKED_FILE_BYTES)) keep.add(relative);
		} catch {
			// gone: its entry goes with it
		}
	}
	for (const relative of fresh) keep.add(relative);
	await writeExcludes(ctx, [...keep].sort());

	if (tracked.size > 0) {
		// `-f` drops entries whose staged content also changed; `--ignore-unmatch` skips untracked links safely.
		const removed = await git(ctx, ["rm", "--cached", "-f", "-r", "--ignore-unmatch", "-q", "--", ...tracked]);
		if (!removed.ok) return fail(gitReason("Could not drop excluded paths from the checkpoint index", removed));
	}
	return succeed(undefined);
}

/** Stages the working tree into the shadow index and returns its tree id. */
async function stageWorkingTree(ctx: WorkCtx): Promise<CheckpointResult<string>> {
	const ready = await ensureShadow(ctx);
	if (!ready.ok) return ready;
	const guard = await guardLargeFiles(ctx);
	if (!guard.ok) return guard;

	const add = await git(ctx, ["add", "-A", "--ignore-errors", "--", "."]);
	if (!add.ok && !/unable to (?:stat|index file|open)|open\(|permission denied|could not open/i.test(add.stderr)) {
		// A file locked by another program should not sink the whole snapshot.
		return fail(gitReason("Could not stage the workspace", add));
	}
	const written = await git(ctx, ["write-tree"]);
	const tree = written.stdout.trim();
	if (!written.ok || !SHA_PATTERN.test(tree)) {
		return fail(gitReason("Could not record the workspace tree", written));
	}
	return succeed(tree);
}

// ---------------------------------------------------------------------------
// Tree comparison
// ---------------------------------------------------------------------------

type TreeChange = {
	readonly path: string;
	readonly status: "A" | "M" | "D";
	/** Submodule or embedded repository: never written or removed by a rollback. */
	readonly gitlink: boolean;
};

/** What changes going from tree `from` to tree `to`. */
async function treeChanges(ctx: Ctx, from: string, to: string): Promise<CheckpointResult<TreeChange[]>> {
	const run = await git(ctx, ["diff-tree", "-r", "--raw", "--no-renames", "--no-abbrev", "-z", from, to], {
		maxBuffer: BIG_BUFFER,
	});
	if (!run.ok) return fail(gitReason("Could not compare checkpoints", run));
	const fields = run.stdout.split("\0");
	const changes: TreeChange[] = [];
	for (let i = 0; i < fields.length; i += 2) {
		const head = fields[i] ?? "";
		const file = fields[i + 1];
		if (!head.startsWith(":") || file === undefined || file === "") continue;
		const [oldMode = "", newMode = "", , , letter = "M"] = head.slice(1).split(" ");
		const status = letter.startsWith("A") ? "A" : letter.startsWith("D") ? "D" : "M";
		changes.push({ path: file, status, gitlink: oldMode === "160000" || newMode === "160000" });
	}
	return succeed(changes);
}

async function countTreeFiles(ctx: Ctx, tree: string): Promise<number> {
	const run = await git(ctx, ["ls-tree", "-r", "--name-only", "-z", tree], { maxBuffer: BIG_BUFFER });
	if (!run.ok) return 0;
	return run.stdout.split("\0").filter(Boolean).length;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

function cleanLabel(label: string): string {
	const single = String(label ?? "")
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 200);
	return single || "Checkpoint";
}

function newCheckpointId(): string {
	return `cp-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

function refName(id: string): string {
	return `refs/checkpoints/${id}`;
}

function limitFor(maxCheckpoints: number | undefined): number {
	if (maxCheckpoints === undefined || !Number.isFinite(maxCheckpoints)) return DEFAULT_MAX_CHECKPOINTS;
	return Math.max(1, Math.floor(maxCheckpoints));
}

type CreateOptions = {
	readonly label: string;
	readonly kind?: CheckpointKind;
	readonly agent?: string;
	readonly chatId?: string;
	readonly maxCheckpoints?: number;
	readonly skipIfUnchanged?: boolean;
};

/** Pins an already-staged tree as a checkpoint. Runs inside the queue. */
async function recordCheckpoint(
	ctx: WorkCtx,
	tree: string,
	options: CreateOptions,
	protect: readonly string[] = [],
): Promise<CheckpointResult<CheckpointInfo>> {
	const meta = await readMeta(ctx);
	const newest = meta[meta.length - 1];
	if (options.skipIfUnchanged === true && newest && newest.tree === tree) return succeed(newest);

	const label = cleanLabel(options.label);
	const commit = await git(ctx, ["-c", "commit.gpgsign=false", "commit-tree", tree, "-m", label]);
	const commitId = commit.stdout.trim();
	if (!commit.ok || !SHA_PATTERN.test(commitId)) {
		return fail(gitReason("Could not record the checkpoint", commit));
	}

	const id = newCheckpointId();
	const pinned = await git(ctx, ["update-ref", refName(id), commitId]);
	if (!pinned.ok) return fail(gitReason("Could not pin the checkpoint", pinned));

	let filesChanged: number | undefined;
	if (newest) {
		const changes = await treeChanges(ctx, newest.tree, tree);
		if (changes.ok) filesChanged = changes.value.length;
	} else {
		filesChanged = await countTreeFiles(ctx, tree);
	}

	const info: CheckpointInfo = {
		id,
		workspaceId: ctx.workspaceId,
		tree,
		label,
		kind: options.kind ?? "manual",
		createdAt: Date.now(),
		...(options.agent ? { agent: options.agent } : {}),
		...(options.chatId ? { chatId: options.chatId } : {}),
		...(filesChanged !== undefined ? { filesChanged } : {}),
	};

	const next = [...meta, info];
	const limit = limitFor(options.maxCheckpoints);
	const keepIds = new Set<string>([id, ...protect]);
	let pruned = false;
	while (next.length > limit) {
		// Evict automatic pre-turn snapshots first so manual user checkpoints are preserved.
		let victimIndex = next.findIndex((entry) => entry.kind === "auto" && !keepIds.has(entry.id));
		if (victimIndex === -1) victimIndex = next.findIndex((entry) => entry.kind === "pre-restore" && !keepIds.has(entry.id));
		if (victimIndex === -1) victimIndex = next.findIndex((entry) => !keepIds.has(entry.id));
		if (victimIndex === -1) break;
		const [victim] = next.splice(victimIndex, 1);
		if (victim) {
			await git(ctx, ["update-ref", "-d", refName(victim.id)]);
			pruned = true;
		}
	}
	await writeMeta(ctx, next);
	if (pruned) await git(ctx, ["gc", "--auto", "--quiet"]);
	return succeed(info);
}

export async function createCheckpoint(options: {
	checkpointsRoot: string;
	workspaceId: string;
	workspacePath: string;
	label: string;
	kind?: CheckpointKind;
	agent?: string;
	chatId?: string;
	maxCheckpoints?: number;
	skipIfUnchanged?: boolean;
}): Promise<CheckpointResult<CheckpointInfo>> {
	const made = makeCtx(options.checkpointsRoot, options.workspaceId, options.workspacePath, true);
	if (!made.ok) return made;
	const work = requireWork(made.value);
	if (!work.ok) return work;
	const ctx = work.value;
	return enqueue(ctx.queueKey, () =>
		guarded(async () => {
			const tree = await stageWorkingTree(ctx);
			if (!tree.ok) return tree;
			return recordCheckpoint(ctx, tree.value, options);
		}),
	);
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export async function listCheckpoints(options: {
	checkpointsRoot: string;
	workspaceId: string;
	workspacePath?: string;
}): Promise<CheckpointInfo[]> {
	const made = makeCtx(options.checkpointsRoot, options.workspaceId, options.workspacePath ?? null, false);
	// A workspace path that is gone just means no live comparison.
	const base = made.ok ? made : makeCtx(options.checkpointsRoot, options.workspaceId, null, false);
	if (!base.ok) return [];
	const ctx = base.value;

	return enqueue(ctx.queueKey, async () => {
		const meta = await readMeta(ctx);
		const newestFirst = [...meta].reverse();
		if (ctx.workspacePath === null || newestFirst.length === 0) return newestFirst;
		if (!existsSync(path.join(ctx.shadowDir, "HEAD"))) return newestFirst;

		try {
			const withGit = makeCtx(options.checkpointsRoot, options.workspaceId, ctx.workspacePath, true);
			if (!withGit.ok) return newestFirst;
			const work = requireWork(withGit.value);
			if (!work.ok) return newestFirst;
			const current = await stageWorkingTree(work.value);
			if (!current.ok) return newestFirst;

			const counts = new Map<string, number>();
			const out: CheckpointInfo[] = [];
			for (const info of newestFirst) {
				let count = counts.get(info.tree);
				if (count === undefined) {
					if (info.tree === current.value) {
						count = 0;
					} else {
						const changes = await treeChanges(work.value, info.tree, current.value);
						if (!changes.ok) {
							out.push(info);
							continue;
						}
						count = changes.value.length;
					}
					counts.set(info.tree, count);
				}
				out.push({ ...info, filesChanged: count });
			}
			return out;
		} catch {
			return newestFirst;
		}
	});
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

function capText(text: string, maxBytes: number): { text: string; truncated: boolean } {
	const bytes = Buffer.from(text, "utf8");
	if (bytes.length <= maxBytes) return { text, truncated: false };
	const cut = bytes.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD+$/, "");
	return { text: cut, truncated: true };
}

export async function diffCheckpoint(options: {
	checkpointsRoot: string;
	workspaceId: string;
	workspacePath: string;
	checkpointId: string;
	maxPatchBytes?: number;
}): Promise<CheckpointResult<CheckpointDiff>> {
	const made = makeCtx(options.checkpointsRoot, options.workspaceId, options.workspacePath, true);
	if (!made.ok) return made;
	const work = requireWork(made.value);
	if (!work.ok) return work;
	const ctx = work.value;
	const maxPatch =
		options.maxPatchBytes !== undefined && Number.isFinite(options.maxPatchBytes) && options.maxPatchBytes > 0
			? Math.floor(options.maxPatchBytes)
			: DEFAULT_MAX_PATCH_BYTES;

	return enqueue(ctx.queueKey, () =>
		guarded(async () => {
			const checkpoint = (await readMeta(ctx)).find((entry) => entry.id === options.checkpointId);
			if (!checkpoint) return fail("That checkpoint does not exist.");

			// The shadow index doubles as the cache: staging is incremental.
			const current = await stageWorkingTree(ctx);
			if (!current.ok) return current;
			if (current.value === checkpoint.tree) {
				return succeed({ checkpoint, files: [], stat: "", patch: "", truncated: false });
			}

			const changes = await treeChanges(ctx, checkpoint.tree, current.value);
			if (!changes.ok) return changes;
			const files = changes.value.map((change) => ({ path: change.path, status: change.status }));

			const diffArgs = ["diff-tree", "-r", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv"];
			const stat = await git(ctx, [...diffArgs, "--stat=100", checkpoint.tree, current.value], {
				maxBuffer: 4 * 1024 * 1024,
			});
			const patch = await git(ctx, [...diffArgs, "-p", checkpoint.tree, current.value], {
				maxBuffer: Math.max(maxPatch * 4, 256 * 1024),
			});
			if (!patch.ok && !patch.overflow) return fail(gitReason("Could not build the patch", patch));

			const cappedPatch = capText(patch.stdout, maxPatch);
			return succeed({
				checkpoint,
				files,
				stat: stat.ok || stat.overflow ? stat.stdout.trimEnd() : "",
				patch: cappedPatch.text,
				truncated: cappedPatch.truncated || patch.overflow,
			});
		}),
	);
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

/** Removes one tracked file (never anything under `.git`) and prunes empty parents. */
async function removeTrackedFile(workspacePath: string, relative: string): Promise<boolean> {
	if (relative.split(/[\\/]+/).some((segment) => segment.toLowerCase() === ".git")) return false;
	const guard = resolveInsideReal(workspacePath, relative);
	if (!guard.ok) return false;
	try {
		const stats = await lstat(guard.path);
		if (stats.isDirectory()) return false;
		await unlink(guard.path);
	} catch {
		return false;
	}

	let folder = path.dirname(guard.path);
	for (;;) {
		const inside = toRelative(workspacePath, folder);
		if (!inside) break; // the workspace root itself, or outside it
		try {
			await rmdir(folder); // fails unless the folder is empty
		} catch {
			break;
		}
		folder = path.dirname(folder);
	}
	return true;
}

export async function restoreCheckpoint(options: {
	checkpointsRoot: string;
	workspaceId: string;
	workspacePath: string;
	checkpointId: string;
}): Promise<
	CheckpointResult<{ safetyCheckpoint: CheckpointInfo | null; restoredFiles: number; removedFiles: number }>
> {
	const made = makeCtx(options.checkpointsRoot, options.workspaceId, options.workspacePath, true);
	if (!made.ok) return made;
	const work = requireWork(made.value);
	if (!work.ok) return work;
	const ctx = work.value;

	return enqueue(ctx.queueKey, () =>
		guarded(async () => {
			const meta = await readMeta(ctx);
			const checkpoint = meta.find((entry) => entry.id === options.checkpointId);
			if (!checkpoint) return fail("That checkpoint does not exist.");
			if (!existsSync(path.join(ctx.shadowDir, "HEAD"))) return fail("The checkpoint store is missing.");

			// The rollback must be undoable, so the live state is staged first.
			const current = await stageWorkingTree(ctx);
			if (!current.ok) return current;

			if (current.value === checkpoint.tree) {
				return succeed({ safetyCheckpoint: null, restoredFiles: 0, removedFiles: 0 });
			}

			const changes = await treeChanges(ctx, current.value, checkpoint.tree);
			if (!changes.ok) return changes;

			// Pre-flight every affected path before modifying or deleting anything:
			// 1. Refuse symlinks/junctions anywhere along a path so git never writes outside workspacePath.
			// 2. Refuse overwriting a directory where a file used to be (checkout-index -f would nuke ignored subtrees).
			// 3. Refuse overwriting an untracked/excluded file on disk (e.g. a >2 MB file or newly gitignored .env).
			for (const change of changes.value) {
				if (change.gitlink) continue;
				if (change.path.split(/[\\/]+/).some((segment) => segment.toLowerCase() === ".git")) {
					return fail(`Cannot safely roll back: "${change.path}" touches .git.`);
				}
				if (await hasLinkedSegment(ctx.workspacePath, change.path)) {
					return fail(`Cannot safely roll back: "${change.path}" crosses a symlink or junction.`);
				}
				const guard = resolveInside(ctx.workspacePath, change.path);
				if (!guard.ok) {
					return fail(`Cannot safely roll back "${change.path}": ${guard.reason}`);
				}
				if (change.status !== "D") {
					try {
						const stats = await lstat(guard.path);
						if (stats.isDirectory()) {
							return fail(`Cannot safely roll back: "${change.path}" is now a directory on disk.`);
						}
						if (change.status === "A") {
							return fail(
								`Cannot safely roll back: "${change.path}" exists on disk outside checkpoint tracking (over 2 MB or ignored) and would be overwritten.`,
							);
						}
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
							return fail(`Cannot safely inspect "${change.path}" before rollback.`);
						}
					}
				}
			}

			const recorded = await recordCheckpoint(
				ctx,
				current.value,
				{ label: `Before rollback: ${checkpoint.label}`, kind: "pre-restore" },
				[checkpoint.id],
			);
			if (!recorded.ok) return fail(`Could not save a safety checkpoint, so nothing was changed. ${recorded.reason}`);
			const safety: CheckpointInfo = recorded.value;

			// Only files the shadow index knows about can be removed, so ignored
			// folders such as node_modules are never walked, let alone deleted.
			let removedFiles = 0;
			for (const change of changes.value) {
				if (change.status !== "D" || change.gitlink) continue;
				if (await removeTrackedFile(ctx.workspacePath, change.path)) removedFiles += 1;
			}

			const toWrite = changes.value.filter((change) => change.status !== "D" && !change.gitlink);

			const readTree = await git(ctx, ["read-tree", checkpoint.tree]);
			if (!readTree.ok) return fail(gitReason(restoreFailure(safety), readTree));
			if (toWrite.length > 0) {
				const checkout = await git(ctx, ["checkout-index", "-f", "-q", "-z", "--stdin"], {
					input: `${toWrite.map((change) => change.path).join("\0")}\0`,
				});
				if (!checkout.ok) return fail(gitReason(restoreFailure(safety), checkout));
			}

			return succeed({ safetyCheckpoint: safety, restoredFiles: toWrite.length, removedFiles });
		}),
	);
}

function restoreFailure(safety: CheckpointInfo | null): string {
	return safety
		? `Rollback stopped part way; checkpoint ${safety.id} holds the state from before it`
		: "Rollback failed";
}

// ---------------------------------------------------------------------------
// Delete and report
// ---------------------------------------------------------------------------

export async function deleteCheckpoint(options: {
	checkpointsRoot: string;
	workspaceId: string;
	checkpointId: string;
}): Promise<CheckpointResult<void>> {
	const made = makeCtx(options.checkpointsRoot, options.workspaceId, null, false);
	if (!made.ok) return made;
	const ctx = made.value;

	return enqueue(ctx.queueKey, () =>
		guarded(async () => {
			const meta = await readMeta(ctx);
			const checkpoint = meta.find((entry) => entry.id === options.checkpointId);
			if (!checkpoint) return fail("That checkpoint does not exist.");

			if (existsSync(path.join(ctx.shadowDir, "HEAD"))) {
				const gitBin = locateGit();
				if (!gitBin) return fail("Git is not installed, so checkpoints are unavailable.");
				const removed = await git({ ...ctx, gitBin }, ["update-ref", "-d", refName(checkpoint.id)]);
				if (!removed.ok) return fail(gitReason("Could not delete the checkpoint", removed));
			}
			await writeMeta(
				ctx,
				meta.filter((entry) => entry.id !== checkpoint.id),
			);
			return succeed(undefined);
		}),
	);
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

function formatTime(ms: number): string {
	const date = new Date(ms);
	if (Number.isNaN(date.getTime())) return "unknown time";
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function formatCheckpointsReport(list: readonly CheckpointInfo[]): string {
	if (list.length === 0) return "No checkpoints yet.";
	const lines = [`Checkpoints (${list.length}), newest first:`];
	for (const info of list) {
		const parts = [`${info.id}`, formatTime(info.createdAt), `[${info.kind}]`, info.label];
		if (info.filesChanged !== undefined) {
			parts.push(`(${info.filesChanged} ${info.filesChanged === 1 ? "file" : "files"})`);
		}
		if (info.agent) parts.push(`by ${info.agent}`);
		lines.push(`- ${parts.join("  ")}`);
	}
	lines.push("Roll back with the checkpoint id; a safety checkpoint is saved first.");
	return lines.join("\n");
}
