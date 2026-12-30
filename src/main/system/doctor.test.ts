import { describe, expect, test } from "vitest";
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatDoctorReport, runDoctor, type DoctorDeps } from "./doctor.ts";

function makeEnv() {
	const root = mkdtempSync(join(tmpdir(), "teezos-doctor-test-"));
	const homeDir = join(root, "home");
	const tempDir = join(root, "tmp");
	const vaultDir = join(root, "vault");
	mkdirSync(homeDir, { recursive: true });
	mkdirSync(tempDir, { recursive: true });
	mkdirSync(vaultDir, { recursive: true });
	return { root, homeDir, tempDir, vaultDir };
}

function baseDeps(env: ReturnType<typeof makeEnv>): DoctorDeps {
	return {
		now: () => 1_700_000_000_000,
		gitPath: "/usr/bin/git",
		nodePath: "/usr/bin/node",
		github: { installed: true, signedIn: true, login: "testuser", host: "github.com", version: "2.60.0" },
		providers: [
			{ id: "claude", label: "Claude Code", ready: true, note: "", modelCount: 4 },
			{ id: "codex", label: "Codex (ChatGPT)", ready: false, note: "codex-logged-out", modelCount: 0 },
			{ id: "agy", label: "Antigravity (Gemini)", ready: true, note: "", modelCount: 8 },
		],
		vaultPath: env.vaultDir,
		readVaultGit: async () => ({ branch: "main", upstream: "origin/main", ahead: 0, behind: 0, files: {} }),
		connections: { total: 2, enabled: 1 },
		homeDir: env.homeDir,
		tempDir: env.tempDir,
	};
}

describe("runDoctor", () => {
	test("reports healthy setup and warns on signed-out optional AI without failing overall", async () => {
		const env = makeEnv();
		writeFileSync(join(env.vaultDir, "CLAUDE.md"), "# Guide\n", "utf8");
		writeFileSync(join(env.vaultDir, "AGENTS.md"), "# Agents\n", "utf8");

		const report = await runDoctor(baseDeps(env));
		expect(report.ok).toBe(true);
		expect(report.summary.error).toBe(0);
		expect(report.checks.find((c) => c.id === "git")?.status).toBe("ok");
		expect(report.checks.find((c) => c.id === "vault")?.status).toBe("ok");
		expect(report.checks.find((c) => c.id === "agent-codex")?.status).toBe("warn");

		const formatted = formatDoctorReport(report);
		expect(formatted).toContain("TeezOS Doctor:");
		expect(formatted).toContain("[OK] Git binary");
		expect(formatted).not.toContain("\u2014");
	});

	test("marks errors when git is missing or zero AIs are ready", async () => {
		const env = makeEnv();
		const report = await runDoctor({
			...baseDeps(env),
			gitPath: null,
			providers: [
				{ id: "claude", label: "Claude Code", ready: false, note: "not installed", modelCount: 0 },
				{ id: "codex", label: "Codex", ready: false, note: "not installed", modelCount: 0 },
			],
		});
		expect(report.ok).toBe(false);
		expect(report.summary.error).toBe(3);
	});

	test("detects unsynced skills between ~/.claude/skills and ~/.agents/skills", async () => {
		const env = makeEnv();
		writeFileSync(join(env.vaultDir, "CLAUDE.md"), "# Guide\n", "utf8");
		const claudeSkill = join(env.homeDir, ".claude", "skills", "shared-skill");
		const agentsSkill = join(env.homeDir, ".agents", "skills", "shared-skill");
		const onlyClaude = join(env.homeDir, ".claude", "skills", "claude-only");
		mkdirSync(claudeSkill, { recursive: true });
		mkdirSync(agentsSkill, { recursive: true });
		mkdirSync(onlyClaude, { recursive: true });
		writeFileSync(join(claudeSkill, "SKILL.md"), "---\nname: shared-skill\n---\n", "utf8");
		writeFileSync(join(agentsSkill, "SKILL.md"), "---\nname: shared-skill\n---\n", "utf8");
		writeFileSync(join(onlyClaude, "SKILL.md"), "---\nname: claude-only\n---\n", "utf8");

		const report = await runDoctor(baseDeps(env));
		const check = report.checks.find((c) => c.id === "skills-sync");
		expect(check?.status).toBe("warn");
		expect(check?.detail).toContain("1 only installed for one AI family");
	});

	test("finds and cleans stale teezos-img-* folders when fix is enabled while preserving fresh ones", async () => {
		const env = makeEnv();
		writeFileSync(join(env.vaultDir, "CLAUDE.md"), "# Guide\n", "utf8");
		const nowMs = 1_700_000_000_000;
		const staleDir = join(env.tempDir, "teezos-img-stale1");
		const freshDir = join(env.tempDir, "teezos-img-fresh1");
		const unrelatedDir = join(env.tempDir, "other-temp");
		mkdirSync(staleDir);
		mkdirSync(freshDir);
		mkdirSync(unrelatedDir);

		const oldDate = new Date(nowMs - 24 * 60 * 60 * 1000);
		const freshDate = new Date(nowMs - 60 * 1000);
		utimesSync(staleDir, oldDate, oldDate);
		utimesSync(freshDir, freshDate, freshDate);
		utimesSync(unrelatedDir, oldDate, oldDate);

		const dryRun = await runDoctor({ ...baseDeps(env), now: () => nowMs, fix: false });
		const dryCheck = dryRun.checks.find((c) => c.id === "temp-images");
		expect(dryCheck?.status).toBe("warn");
		expect(dryCheck?.fixable).toBe(true);
		expect(existsSync(staleDir)).toBe(true);

		const fixed = await runDoctor({ ...baseDeps(env), now: () => nowMs, fix: true });
		expect(fixed.fixedCount).toBe(1);
		expect(fixed.checks.find((c) => c.id === "temp-images")?.status).toBe("ok");
		expect(existsSync(staleDir)).toBe(false);
		expect(existsSync(freshDir)).toBe(true);
		expect(existsSync(unrelatedDir)).toBe(true);
	});
});
