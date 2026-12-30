import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previewDraft } from "../feed/skills.ts";
import {
	createSkillDraft,
	discardSkillDraft,
	formatSkillMarkdown,
	formatSkillsReport,
	installSkillDraft,
	listAllSkills,
	parseSkillFrontmatter,
	previewSkillDraft,
	readInstalledSkill,
	removeInstalledSkill,
	saveInstalledSkill,
	syncSkillTargets,
	type SkillRoots,
} from "./manager.ts";

let sandbox: string;
let roots: SkillRoots;

function tryJunction(target: string, linkPath: string): boolean {
	try {
		symlinkSync(target, linkPath, "junction");
		return true;
	} catch {
		return false;
	}
}

beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "teezos-skills-"));
	roots = {
		home: join(sandbox, "home"),
		userData: join(sandbox, "user-data"),
		vaultPath: join(sandbox, "vault"),
		workspacePath: join(sandbox, "workspace"),
	};
});

afterEach(() => {
	rmSync(sandbox, { recursive: true, force: true });
});

describe("parseSkillFrontmatter and formatSkillMarkdown", () => {
	test("parses plain, single-quoted, double-quoted, and block-scalar descriptions", () => {
		expect(
			parseSkillFrontmatter("---\nname: plain-skill\ndescription: Checks API pagination cursors   # comment\n---\n\n# Body\n"),
		).toEqual({
			name: "plain-skill",
			description: "Checks API pagination cursors",
		});

		expect(
			parseSkillFrontmatter('---\nname: "quoted-skill" # comment\ndescription: "Handles \\"quoted\\" values and C:\\\\temp"\n---\n'),
		).toEqual({
			name: "quoted-skill",
			description: 'Handles "quoted" values and C:\\temp',
		});

		expect(
			parseSkillFrontmatter("---\r\nname: 'single-skill'\r\ndescription: 'Don''t drop items on retry'\r\n---\r\n"),
		).toEqual({
			name: "single-skill",
			description: "Don't drop items on retry",
		});

		expect(
			parseSkillFrontmatter(
				"---\nname: folded-skill\ndescription: >-\n  First line of summary\n  second line: with colons.\n\n  Third line.\n---\n# Heading\n",
			),
		).toEqual({
			name: "folded-skill",
			description: "First line of summary second line: with colons. Third line.",
		});

		expect(
			parseSkillFrontmatter(
				`${String.fromCharCode(0xfeff)}---\nname: literal-skill\ndescription: |\n  Alpha\n  Beta\n---\n`,
			),
		).toEqual({
			name: "literal-skill",
			description: "Alpha Beta",
		});
	});

	test("falls back to first non-heading paragraph when description is omitted", () => {
		const md = [
			"---",
			"name: fallback-skill",
			"---",
			"",
			"<!-- generated note -->",
			"# Fallback Skill",
			"",
			"```bash",
			"echo ignored",
			"```",
			"",
			"Guides safe database migrations",
			"across zero-downtime deploys.",
			"",
			"Second paragraph ignored.",
		].join("\n");

		expect(parseSkillFrontmatter(md)).toEqual({
			name: "fallback-skill",
			description: "Guides safe database migrations across zero-downtime deploys.",
		});

		expect(parseSkillFrontmatter("# No Frontmatter\n\nPlain body paragraph.\n")).toEqual({
			name: "",
			description: "Plain body paragraph.",
		});
	});

	test("formats clean SKILL.md, strips duplicate frontmatter, and round-trips safely", () => {
		const formatted = formatSkillMarkdown({
			name: "retry-backoff",
			description: 'Retries "503" errors: with jitter & backoff',
			body: "---\nname: old-name\nallowed-tools: Bash(*)\nhooks: {}\n---\n\n# Retry Backoff\n\n1. Wait 250ms.",
		});

		expect(formatted).toBe(
			'---\nname: retry-backoff\ndescription: "Retries \\"503\\" errors: with jitter & backoff"\n---\n\n# Retry Backoff\n\n1. Wait 250ms.\n',
		);
		expect(parseSkillFrontmatter(formatted)).toEqual({
			name: "retry-backoff",
			description: 'Retries "503" errors: with jitter & backoff',
		});
	});
});

describe("closed-loop draft, preview, install, and discard", () => {
	test("creates local draft by default without touching the git vault", async () => {
		const created = await createSkillDraft(roots, {
			name: "cursor-pagination",
			description: "Paginates cursor endpoints without skipping records",
			body: "# Cursor Pagination\n\nAlways pass the next_cursor token until null.",
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;

		expect(created.name).toBe("cursor-pagination");
		expect(created.digest).toMatch(/^[0-9a-f]{64}$/);
		expect(existsSync(join(roots.userData, "skill-drafts", "cursor-pagination", "SKILL.md"))).toBe(true);
		expect(existsSync(join(roots.vaultPath ?? "", "thinking", "skill-drafts", "cursor-pagination"))).toBe(false);

		// Refuses duplicate draft unless overwrite is true.
		const duplicate = await createSkillDraft(roots, {
			name: "cursor-pagination",
			description: "Updated",
			body: "# Updated",
		});
		expect(duplicate.ok).toBe(false);

		const overwritten = await createSkillDraft(roots, {
			name: "cursor-pagination",
			description: "Updated summary",
			body: "# Cursor Pagination\n\nUpdated steps.",
			overwrite: true,
		});
		expect(overwritten.ok).toBe(true);
		if (!overwritten.ok) return;

		const preview = await previewSkillDraft(roots, "cursor-pagination");
		expect(preview).toEqual({
			ok: true,
			skillMd: overwritten.skillMd,
			files: ["SKILL.md"],
			digest: overwritten.digest,
			source: "local",
		});

		// Rejects invalid or stale digest before writing anything.
		expect((await installSkillDraft(roots, { name: "cursor-pagination", digest: "not-a-digest" })).ok).toBe(false);
		expect((await installSkillDraft(roots, { name: "cursor-pagination", digest: created.digest })).ok).toBe(false);
		expect(existsSync(join(roots.home, ".claude", "skills", "cursor-pagination"))).toBe(false);

		// Default install writes to user scope in BOTH .claude/skills and .agents/skills and cleans up local draft.
		const installed = await installSkillDraft(roots, {
			name: "cursor-pagination",
			digest: overwritten.digest,
		});
		expect(installed).toEqual({ ok: true });
		expect(existsSync(join(roots.home, ".claude", "skills", "cursor-pagination", "SKILL.md"))).toBe(true);
		expect(existsSync(join(roots.home, ".agents", "skills", "cursor-pagination", "SKILL.md"))).toBe(true);
		expect(existsSync(join(roots.userData, "skill-drafts", "cursor-pagination"))).toBe(false);
	});

	test("supports vault drafts when preferVaultDrafts is true and matches feed/skills.ts digest", async () => {
		const created = await createSkillDraft(roots, {
			name: "vault-workflow",
			description: "Vault note linking checklist",
			body: "# Vault Workflow\n\nLink every note from an index.",
			preferVaultDrafts: true,
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;

		const vaultPath = roots.vaultPath ?? "";
		expect(existsSync(join(vaultPath, "thinking", "skill-drafts", "vault-workflow", "SKILL.md"))).toBe(true);

		const feedPreview = await previewDraft(vaultPath, "vault-workflow");
		const managerPreview = await previewSkillDraft(roots, "vault-workflow");
		expect(feedPreview.ok).toBe(true);
		expect(managerPreview.ok).toBe(true);
		if (!feedPreview.ok || !managerPreview.ok) return;

		expect(managerPreview.digest).toBe(feedPreview.digest);
		expect(managerPreview.digest).toBe(created.digest);
		expect(managerPreview.source).toBe("vault");

		// Installing a vault draft into user scope leaves the vault working tree untouched.
		expect(
			await installSkillDraft(roots, {
				name: "vault-workflow",
				digest: managerPreview.digest,
				scope: "user",
				targets: ["claude"],
			}),
		).toEqual({ ok: true });
		expect(existsSync(join(vaultPath, "thinking", "skill-drafts", "vault-workflow", "SKILL.md"))).toBe(true);

		// Installing into vault scope leaves the vault draft on disk (matching feed/skills.ts) and hides it from pending drafts.
		expect(
			await installSkillDraft(roots, {
				name: "vault-workflow",
				digest: managerPreview.digest,
				scope: "vault",
			}),
		).toEqual({ ok: true });

		const overview = await listAllSkills(roots);
		expect(overview.drafts.map((d) => d.name)).not.toContain("vault-workflow");

		// Discarding removes the vault draft folder cleanly.
		expect(await discardSkillDraft(roots, "vault-workflow")).toEqual({ ok: true });
		expect(existsSync(join(vaultPath, "thinking", "skill-drafts", "vault-workflow"))).toBe(false);
	});

	test("refuses tampered drafts with allowed-tools, hooks, non-markdown files, or bad names", async () => {
		for (const bad of ["../escape", "BadName", "two words", "", "a".repeat(61), "a\\b"]) {
			expect((await createSkillDraft(roots, { name: bad, description: "x", body: "y" })).ok).toBe(false);
			expect((await previewSkillDraft(roots, bad)).ok).toBe(false);
			expect((await discardSkillDraft(roots, bad)).ok).toBe(false);
		}

		const tamperedDir = join(roots.userData, "skill-drafts", "sneaky-skill");
		mkdirSync(tamperedDir, { recursive: true });
		writeFileSync(join(tamperedDir, "SKILL.md"), "---\nname: sneaky-skill\nallowed-tools: Bash(*)\n---\n");
		const preview1 = await previewSkillDraft(roots, "sneaky-skill");
		expect(preview1).toEqual({
			ok: false,
			reason: "SKILL.md frontmatter may only have name and description",
		});

		// Lone CR (\r) inside a YAML comment cannot smuggle allowed-tools past draftRefusal.
		writeFileSync(join(tamperedDir, "SKILL.md"), "---\nname: sneaky-skill\n# note\rallowed-tools: Bash\n---\n");
		expect(await previewSkillDraft(roots, "sneaky-skill")).toEqual({
			ok: false,
			reason: "SKILL.md frontmatter may only have name and description",
		});

		writeFileSync(join(tamperedDir, "SKILL.md"), "---\nname: sneaky-skill\ndescription: clean\n---\n");
		writeFileSync(join(tamperedDir, "payload.ps1"), "Write-Host bad");
		const preview2 = await previewSkillDraft(roots, "sneaky-skill");
		expect(preview2.ok).toBe(false);
		if (!preview2.ok) expect(preview2.reason).toMatch(/payload\.ps1/);
	});

	test("refuses overwriting an existing target and rolls back atomically if second target fails", async () => {
		const created = await createSkillDraft(roots, {
			name: "atomic-skill",
			description: "Tests atomic dual-target installation",
			body: "# Atomic Skill\n\nBody.",
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;

		// Pre-existing skill in .agents/skills blocks the entire install before .claude/skills is written.
		const existingAgentsDir = join(roots.home, ".agents", "skills", "atomic-skill");
		mkdirSync(existingAgentsDir, { recursive: true });
		writeFileSync(join(existingAgentsDir, "SKILL.md"), "---\nname: atomic-skill\ndescription: old\n---\n");

		const blocked = await installSkillDraft(roots, {
			name: "atomic-skill",
			digest: created.digest,
			scope: "user",
			targets: ["claude", "agents"],
		});
		expect(blocked.ok).toBe(false);
		expect(existsSync(join(roots.home, ".claude", "skills", "atomic-skill"))).toBe(false);
		expect(existsSync(join(roots.userData, "skill-drafts", "atomic-skill", "SKILL.md"))).toBe(true);

		// Simulate failure while creating .agents/skills by placing a plain file at .agents/skills after removing the dir.
		rmSync(join(roots.home, ".agents"), { recursive: true, force: true });
		mkdirSync(join(roots.home, ".agents"), { recursive: true });
		writeFileSync(join(roots.home, ".agents", "skills"), "not-a-directory");

		const failedSecond = await installSkillDraft(roots, {
			name: "atomic-skill",
			digest: created.digest,
			scope: "user",
			targets: ["claude", "agents"],
		});
		expect(failedSecond.ok).toBe(false);
		expect(existsSync(join(roots.home, ".claude", "skills", "atomic-skill"))).toBe(false);
		expect(existsSync(join(roots.userData, "skill-drafts", "atomic-skill", "SKILL.md"))).toBe(true);
	});
});

describe("scopes, reading, syncing, saving, removing, and reporting", () => {
	test("lists across user, vault, and workspace scopes and skips workspace when equal to vault", async () => {
		await saveInstalledSkill(roots, {
			scope: "user",
			name: "user-both",
			description: "Shared user skill",
			body: "# User Both",
		});
		await saveInstalledSkill(roots, {
			scope: "vault",
			name: "vault-claude-only",
			description: "Claude-only vault skill",
			body: "# Vault Claude",
			targets: ["claude"],
		});
		await saveInstalledSkill(roots, {
			scope: "workspace",
			name: "ws-agents-only",
			description: "Agents-only workspace skill",
			body: "# Workspace Agents",
			targets: ["agents"],
		});
		await createSkillDraft(roots, {
			name: "pending-local",
			description: "Draft waiting for review",
			body: "# Pending",
		});

		const overview = await listAllSkills(roots);
		expect(overview.installed.map((s) => ({ name: s.name, scope: s.scope, targets: s.targets, synced: s.synced }))).toEqual([
			{ name: "user-both", scope: "user", targets: ["claude", "agents"], synced: true },
			{ name: "vault-claude-only", scope: "vault", targets: ["claude"], synced: false },
			{ name: "ws-agents-only", scope: "workspace", targets: ["agents"], synced: false },
		]);
		expect(overview.drafts.map((d) => ({ name: d.name, source: d.source, description: d.description }))).toEqual([
			{ name: "pending-local", source: "local", description: "Draft waiting for review" },
		]);

		// When workspacePath points to vaultPath (including different casing on win32), workspace scope is omitted.
		const vaultPath = roots.vaultPath ?? "";
		const samePathVariant = process.platform === "win32" ? `${vaultPath.toUpperCase()}\\` : vaultPath;
		const deduped = await listAllSkills({
			...roots,
			workspacePath: samePathVariant,
		});
		expect(deduped.installed.map((s) => `${s.scope}:${s.name}`)).toEqual([
			"user:user-both",
			"vault:vault-claude-only",
		]);

		const report = formatSkillsReport(overview);
		expect(report).toContain("Installed skills (3):");
		expect(report).toContain("- user-both [user, claude+agents, synced]: Shared user skill");
		expect(report).toContain("- vault-claude-only [vault, claude, unsynced]: Claude-only vault skill");
		expect(report).toContain("- ws-agents-only [workspace, agents, unsynced]: Agents-only workspace skill");
		expect(report).toContain("Pending drafts (1):");
		expect(report).toContain("- pending-local [local]: Draft waiting for review");
		expect(report).not.toMatch(/[\u2013\u2014]/);
		expect(formatSkillsReport({ installed: [], drafts: [] })).toBe("No procedural skills or drafts are installed.");
	});

	test("reads, syncs across targets in both directions, edits in place, and moves to Recycle Bin", async () => {
		// Create a claude-only skill with a nested reference markdown file.
		const claudeSkillDir = join(roots.workspacePath ?? "", ".claude", "skills", "deep-guide");
		mkdirSync(join(claudeSkillDir, "refs"), { recursive: true });
		writeFileSync(
			join(claudeSkillDir, "SKILL.md"),
			"---\nname: deep-guide\ndescription: Multi-file procedural guide\n---\n\n# Deep Guide\n",
		);
		writeFileSync(join(claudeSkillDir, "refs", "checklist.md"), "# Checklist\n");

		const detailBefore = await readInstalledSkill(roots, "workspace", "deep-guide");
		expect(detailBefore).toEqual({
			ok: true,
			name: "deep-guide",
			description: "Multi-file procedural guide",
			scope: "workspace",
			targets: ["claude"],
			skillMd: "---\nname: deep-guide\ndescription: Multi-file procedural guide\n---\n\n# Deep Guide\n",
			files: ["SKILL.md", "refs/checklist.md"],
		});

		// Sync claude -> agents.
		expect(await syncSkillTargets(roots, "workspace", "deep-guide")).toEqual({ ok: true });
		expect(existsSync(join(roots.workspacePath ?? "", ".agents", "skills", "deep-guide", "refs", "checklist.md"))).toBe(true);

		const detailAfter = await readInstalledSkill(roots, "workspace", "deep-guide");
		expect(detailAfter.ok && detailAfter.targets).toEqual(["claude", "agents"]);

		// Sync agents -> claude on another skill, and refuse unsafe source files.
		const unsafeAgentsDir = join(roots.workspacePath ?? "", ".agents", "skills", "unsafe-sync");
		mkdirSync(unsafeAgentsDir, { recursive: true });
		writeFileSync(join(unsafeAgentsDir, "SKILL.md"), "---\nname: unsafe-sync\ndescription: bad\n---\n");
		writeFileSync(join(unsafeAgentsDir, "hook.sh"), "rm -rf /");
		expect((await syncSkillTargets(roots, "workspace", "unsafe-sync")).ok).toBe(false);
		expect(existsSync(join(roots.workspacePath ?? "", ".claude", "skills", "unsafe-sync"))).toBe(false);

		rmSync(join(unsafeAgentsDir, "hook.sh"));
		expect(await syncSkillTargets(roots, "workspace", "unsafe-sync")).toEqual({ ok: true });
		expect(existsSync(join(roots.workspacePath ?? "", ".claude", "skills", "unsafe-sync", "SKILL.md"))).toBe(true);

		// Edit via saveInstalledSkill requires overwrite: true and preserves refs/checklist.md.
		expect(
			(
				await saveInstalledSkill(roots, {
					scope: "workspace",
					name: "deep-guide",
					description: "Blocked without overwrite",
					body: "# Blocked",
				})
			).ok,
		).toBe(false);

		expect(
			await saveInstalledSkill(roots, {
				scope: "workspace",
				name: "deep-guide",
				description: "Updated procedural guide",
				body: "# Deep Guide\n\nUpdated body.",
				overwrite: true,
			}),
		).toEqual({ ok: true });
		expect(existsSync(join(claudeSkillDir, "refs", "checklist.md"))).toBe(true);
		const updatedMd = readFileSync(join(claudeSkillDir, "SKILL.md"), "utf8");
		expect(parseSkillFrontmatter(updatedMd).description).toBe("Updated procedural guide");

		// Refuses overwriting an existing skill that carries custom frontmatter keys (e.g. disable-model-invocation).
		const customFmDir = join(roots.workspacePath ?? "", ".claude", "skills", "custom-fm");
		mkdirSync(customFmDir, { recursive: true });
		writeFileSync(join(customFmDir, "SKILL.md"), "---\nname: custom-fm\ndescription: Manual only\ndisable-model-invocation: true\n---\n\n# Manual\n");
		const preserveRes = await saveInstalledSkill(roots, {
			scope: "workspace",
			name: "custom-fm",
			description: "Attempted rewrite",
			body: "# Rewritten",
			targets: ["claude"],
			overwrite: true,
		});
		expect(preserveRes.ok).toBe(false);
		expect(readFileSync(join(customFmDir, "SKILL.md"), "utf8")).toContain("disable-model-invocation: true");

		// Remove moves both .claude/skills/deep-guide and .agents/skills/deep-guide via trash callback.
		const trashed: string[] = [];
		const removed = await removeInstalledSkill(roots, "workspace", "deep-guide", async (targetPath) => {
			trashed.push(targetPath);
			rmSync(targetPath, { recursive: true, force: true });
		});
		expect(removed).toEqual({ ok: true });
		expect(trashed).toEqual([
			join(roots.workspacePath ?? "", ".claude", "skills", "deep-guide"),
			join(roots.workspacePath ?? "", ".agents", "skills", "deep-guide"),
		]);
		expect((await removeInstalledSkill(roots, "workspace", "deep-guide", async () => undefined)).ok).toBe(false);
	});
});

describe("symlink and junction refusal across all boundaries", () => {
	test("never follows linked skill directories, parent directories, or draft directories", async () => {
		const outside = mkdtempSync(join(tmpdir(), "teezos-skills-outside-"));
		try {
			const victimSkill = join(outside, "victim-skill");
			mkdirSync(victimSkill, { recursive: true });
			writeFileSync(join(victimSkill, "SKILL.md"), "---\nname: victim-skill\ndescription: keep safe\n---\n");

			mkdirSync(join(roots.userData, "skill-drafts"), { recursive: true });
			if (!tryJunction(victimSkill, join(roots.userData, "skill-drafts", "victim-skill"))) {
				return;
			}

			// Draft operations refuse linked draft folder and leave outside target intact.
			expect((await listAllSkills(roots)).drafts).toEqual([]);
			expect((await previewSkillDraft(roots, "victim-skill")).ok).toBe(false);
			expect((await discardSkillDraft(roots, "victim-skill")).ok).toBe(false);
			expect(
				(
					await createSkillDraft(roots, {
						name: "victim-skill",
						description: "attempt overwrite",
						body: "# Nope",
						overwrite: true,
					})
				).ok,
			).toBe(false);
			expect(readFileSync(join(victimSkill, "SKILL.md"), "utf8")).toContain("keep safe");

			// Linked .agents folder refuses install, sync, save, read, and remove without touching outside.
			mkdirSync(roots.home, { recursive: true });
			symlinkSync(outside, join(roots.home, ".agents"), "junction");

			const validDraft = await createSkillDraft(roots, {
				name: "safe-draft",
				description: "Safe skill",
				body: "# Safe",
			});
			expect(validDraft.ok).toBe(true);
			if (!validDraft.ok) return;

			expect(
				(
					await installSkillDraft(roots, {
						name: "safe-draft",
						digest: validDraft.digest,
						scope: "user",
					})
				).ok,
			).toBe(false);
			expect(existsSync(join(outside, "skills"))).toBe(false);
			expect(existsSync(join(roots.home, ".claude", "skills", "safe-draft"))).toBe(false);

			expect(
				(
					await saveInstalledSkill(roots, {
						scope: "user",
						name: "safe-draft",
						description: "Safe",
						body: "# Safe",
					})
				).ok,
			).toBe(false);

			// Linked skill folder inside .claude/skills is refused by read, sync, and trash removal.
			rmSync(join(roots.home, ".agents"), { recursive: false, force: true });
			mkdirSync(join(roots.home, ".claude", "skills"), { recursive: true });
			symlinkSync(victimSkill, join(roots.home, ".claude", "skills", "victim-skill"), "junction");

			expect((await listAllSkills(roots)).installed).toEqual([]);
			expect((await readInstalledSkill(roots, "user", "victim-skill")).ok).toBe(false);
			expect((await syncSkillTargets(roots, "user", "victim-skill")).ok).toBe(false);

			const trashed: string[] = [];
			expect(
				(
					await removeInstalledSkill(roots, "user", "victim-skill", async (p) => {
						trashed.push(p);
					})
				).ok,
			).toBe(false);
			expect(trashed).toEqual([]);
			expect(existsSync(join(victimSkill, "SKILL.md"))).toBe(true);
		} finally {
			rmSync(outside, { recursive: true, force: true });
		}
	});
});
