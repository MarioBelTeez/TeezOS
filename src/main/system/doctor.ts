import { lstat, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { GitStatus } from "../workspace/git.ts";
import type { GhStatus } from "../../shared/github-cli.ts";

/**
 * Workspace and harness health diagnostics (`teezos doctor`), inspired by
 * `hermes doctor [--fix]`. Checks toolchains, AI CLI sign-in states, Brain
 * vault health, cross-AI skill sync drift, MCP connections, and stale temp
 * image directories, with an opt-in safe `--fix` pass for temp hygiene.
 */

export type CheckSeverity = "ok" | "warn" | "error";

export type DoctorCheck = {
	readonly id: string;
	readonly category: "toolchain" | "agents" | "vault" | "skills" | "connections" | "hygiene";
	readonly label: string;
	readonly status: CheckSeverity;
	readonly detail: string;
	readonly fixable?: boolean;
	readonly fixed?: boolean;
};

export type DoctorProviderInfo = {
	readonly id: "claude" | "codex" | "agy";
	readonly label: string;
	readonly ready: boolean;
	readonly note: string;
	readonly modelCount: number;
};

export type DoctorReport = {
	readonly ok: boolean;
	readonly checkedAt: number;
	readonly checks: readonly DoctorCheck[];
	readonly fixedCount: number;
	readonly summary: {
		readonly ok: number;
		readonly warn: number;
		readonly error: number;
	};
};

export type DoctorDeps = {
	readonly fix?: boolean;
	readonly now?: () => number;
	readonly maxTempAgeMs?: number;
	readonly gitPath: string | null;
	readonly nodePath: string | null;
	readonly github: GhStatus | null;
	readonly providers: readonly DoctorProviderInfo[];
	readonly vaultPath: string | null;
	readonly readVaultGit?: (vaultPath: string) => Promise<GitStatus | null>;
	readonly connections?: {
		readonly total: number;
		readonly enabled: number;
	};
	readonly homeDir: string;
	readonly tempDir: string;
};

const DEFAULT_MAX_TEMP_AGE_MS = 12 * 60 * 60 * 1000;
const TEMP_PREFIX = "teezos-img-";
const SKILL_NAME = /^[a-z0-9-]{1,60}$/;

async function isPlainDir(folder: string): Promise<boolean> {
	try {
		const info = await lstat(folder);
		return info.isDirectory() && !info.isSymbolicLink();
	} catch {
		return false;
	}
}

async function fileExists(filePath: string): Promise<boolean> {
	try {
		const info = await stat(filePath);
		return info.isFile();
	} catch {
		return false;
	}
}

async function listSkillNames(skillsDir: string): Promise<Set<string>> {
	const names = new Set<string>();
	if (!(await isPlainDir(skillsDir))) return names;
	try {
		const entries = await readdir(skillsDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isDirectory() || entry.isSymbolicLink() || !SKILL_NAME.test(entry.name)) continue;
			if (await fileExists(join(skillsDir, entry.name, "SKILL.md"))) {
				names.add(entry.name);
			}
		}
	} catch {
		// Unreadable folder returns empty set.
	}
	return names;
}

async function checkTempHygiene(
	tempDir: string,
	nowMs: number,
	maxAgeMs: number,
	fix: boolean,
): Promise<{ readonly check: DoctorCheck; readonly fixed: number }> {
	if (!(await isPlainDir(tempDir))) {
		return {
			fixed: 0,
			check: {
				id: "temp-images",
				category: "hygiene",
				label: "Temporary turn images",
				status: "ok",
				detail: "No temporary folder cleanup needed.",
			},
		};
	}

	let staleDirs: string[] = [];
	try {
		const entries = await readdir(tempDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.name.startsWith(TEMP_PREFIX) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
			const full = join(tempDir, entry.name);
			try {
				const info = await lstat(full);
				if (!info.isDirectory() || info.isSymbolicLink()) continue;
				if (nowMs - info.mtimeMs >= maxAgeMs) staleDirs.push(full);
			} catch {
				// Ignore raced deletions.
			}
		}
	} catch {
		staleDirs = [];
	}

	if (staleDirs.length === 0) {
		return {
			fixed: 0,
			check: {
				id: "temp-images",
				category: "hygiene",
				label: "Temporary turn images",
				status: "ok",
				detail: "No stale teezos-img-* folders found.",
			},
		};
	}

	if (!fix) {
		return {
			fixed: 0,
			check: {
				id: "temp-images",
				category: "hygiene",
				label: "Temporary turn images",
				status: "warn",
				detail: `${staleDirs.length} stale teezos-img-* folder${staleDirs.length === 1 ? "" : "s"} older than 12h. Run teezos doctor --fix to clean up.`,
				fixable: true,
			},
		};
	}

	let removed = 0;
	for (const dir of staleDirs) {
		try {
			await rm(dir, { recursive: true, force: true });
			removed += 1;
		} catch {
			// Best effort on locked files.
		}
	}

	return {
		fixed: removed,
		check: {
			id: "temp-images",
			category: "hygiene",
			label: "Temporary turn images",
			status: removed === staleDirs.length ? "ok" : "warn",
			detail:
				removed === staleDirs.length
					? `Cleaned ${removed} stale teezos-img-* folder${removed === 1 ? "" : "s"}.`
					: `Cleaned ${removed} of ${staleDirs.length} stale teezos-img-* folders.`,
			fixed: removed > 0,
		},
	};
}

export async function runDoctor(deps: DoctorDeps): Promise<DoctorReport> {
	const nowMs = (deps.now ?? Date.now)();
	const maxAgeMs = deps.maxTempAgeMs ?? DEFAULT_MAX_TEMP_AGE_MS;
	const checks: DoctorCheck[] = [];

	// 1. Toolchain: git, node, gh
	checks.push({
		id: "git",
		category: "toolchain",
		label: "Git binary",
		status: deps.gitPath ? "ok" : "error",
		detail: deps.gitPath ? `Found at ${deps.gitPath}` : "Git was not found on PATH. Source control, worktrees, and checkpoints need Git.",
	});

	checks.push({
		id: "node",
		category: "toolchain",
		label: "Node.js runtime",
		status: deps.nodePath ? "ok" : "warn",
		detail: deps.nodePath
			? `Found at ${deps.nodePath}`
			: "Node.js was not found on PATH. npx-based MCP connections and CLI installs need Node.js (Settings -> Chat -> AI connections can install it).",
	});

	if (deps.github) {
		checks.push({
			id: "gh",
			category: "toolchain",
			label: "GitHub CLI (gh)",
			status: deps.github.installed && deps.github.signedIn ? "ok" : "warn",
			detail: !deps.github.installed
				? "gh is not installed (optional, used for PR creation and GitHub tasks)."
				: deps.github.signedIn
					? `Signed in${deps.github.login ? ` as ${deps.github.login}` : ""}${deps.github.host ? ` (${deps.github.host})` : ""}.`
					: "gh is installed but signed out (run gh auth login).",
		});
	}

	// 2. AI Agents
	const readyAgents = deps.providers.filter((p) => p.ready);
	for (const provider of deps.providers) {
		checks.push({
			id: `agent-${provider.id}`,
			category: "agents",
			label: provider.label,
			status: provider.ready ? "ok" : readyAgents.length > 0 ? "warn" : "error",
			detail: provider.ready
				? `Ready (${provider.modelCount} model${provider.modelCount === 1 ? "" : "s"} available)`
				: `Not ready: ${provider.note || "not signed in"}`,
		});
	}

	// 3. Brain Vault
	if (!deps.vaultPath) {
		checks.push({
			id: "vault",
			category: "vault",
			label: "Brain vault",
			status: "warn",
			detail: "No Brain vault configured (Settings -> Brain).",
		});
	} else if (!(await isPlainDir(deps.vaultPath))) {
		checks.push({
			id: "vault",
			category: "vault",
			label: "Brain vault",
			status: "error",
			detail: `Configured vault folder is missing: ${deps.vaultPath}`,
		});
	} else {
		const [hasClaudeMd, hasAgentsMd, hasGeminiMd, git] = await Promise.all([
			fileExists(join(deps.vaultPath, "CLAUDE.md")),
			fileExists(join(deps.vaultPath, "AGENTS.md")),
			fileExists(join(deps.vaultPath, "GEMINI.md")),
			deps.readVaultGit ? deps.readVaultGit(deps.vaultPath) : Promise.resolve(null),
		]);
		const guides = [hasClaudeMd && "CLAUDE.md", hasAgentsMd && "AGENTS.md", hasGeminiMd && "GEMINI.md"].filter(Boolean);
		const dirtyCount = git ? Object.keys(git.files).length : 0;
		const gitNote = !git
			? "not a git repo"
			: `${git.branch || "detached"}${git.behind > 0 ? `, ${git.behind} behind upstream` : ""}${dirtyCount > 0 ? `, ${dirtyCount} uncommitted file${dirtyCount === 1 ? "" : "s"}` : ", clean"}`;
		const badBranch = Boolean(git?.branch && git.branch !== "main" && git.branch !== "master");
		const behind = Boolean(git && git.behind > 0);
		checks.push({
			id: "vault",
			category: "vault",
			label: "Brain vault",
			status: badBranch || behind || guides.length === 0 ? "warn" : "ok",
			detail: `${deps.vaultPath} (${guides.length > 0 ? guides.join(", ") : "no agent guide files"}; ${gitNote})`,
		});
	}

	// 4. Cross-AI Skills sync
	const [claudeSkills, agentSkills] = await Promise.all([
		listSkillNames(join(deps.homeDir, ".claude", "skills")),
		listSkillNames(join(deps.homeDir, ".agents", "skills")),
	]);
	const allSkills = new Set([...claudeSkills, ...agentSkills]);
	let unsynced = 0;
	for (const name of allSkills) {
		if (!claudeSkills.has(name) || !agentSkills.has(name)) unsynced += 1;
	}
	checks.push({
		id: "skills-sync",
		category: "skills",
		label: "Global procedural skills",
		status: unsynced > 0 ? "warn" : "ok",
		detail:
			allSkills.size === 0
				? "No global skills installed yet in ~/.claude/skills or ~/.agents/skills."
				: unsynced === 0
					? `${allSkills.size} skill${allSkills.size === 1 ? "" : "s"} synced across Claude and Agents.`
					: `${allSkills.size} skill${allSkills.size === 1 ? "" : "s"} total (${claudeSkills.size} Claude, ${agentSkills.size} Agents): ${unsynced} only installed for one AI family (Settings -> Skills can sync them).`,
	});

	// 5. Connections
	if (deps.connections) {
		checks.push({
			id: "connections",
			category: "connections",
			label: "MCP connections",
			status: "ok",
			detail:
				deps.connections.total === 0
					? "No MCP connections configured (Settings -> Connections)."
					: `${deps.connections.enabled} active of ${deps.connections.total} configured.`,
		});
	}

	// 6. Hygiene
	const hygiene = await checkTempHygiene(deps.tempDir, nowMs, maxAgeMs, Boolean(deps.fix));
	checks.push(hygiene.check);

	const okCount = checks.filter((c) => c.status === "ok").length;
	const warnCount = checks.filter((c) => c.status === "warn").length;
	const errorCount = checks.filter((c) => c.status === "error").length;

	return {
		ok: errorCount === 0,
		checkedAt: nowMs,
		checks,
		fixedCount: hygiene.fixed,
		summary: { ok: okCount, warn: warnCount, error: errorCount },
	};
}

const ICON: Readonly<Record<CheckSeverity, string>> = {
	ok: "[OK]",
	warn: "[WARN]",
	error: "[ERR]",
};

export function formatDoctorReport(report: DoctorReport): string {
	const head = `TeezOS Doctor: ${report.summary.ok} ok, ${report.summary.warn} warning${report.summary.warn === 1 ? "" : "s"}, ${report.summary.error} error${report.summary.error === 1 ? "" : "s"}${report.fixedCount > 0 ? ` (${report.fixedCount} fixed)` : ""}`;
	const rows = report.checks.map((c) => `${ICON[c.status]} ${c.label}: ${c.detail}`);
	return [head, "", ...rows].join("\n");
}
