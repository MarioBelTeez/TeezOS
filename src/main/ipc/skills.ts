import { homedir, tmpdir } from "node:os";
import { trashName } from "../../shared/platform.ts";
import { app, dialog, ipcMain, shell, type BrowserWindow } from "electron";
import type { SettingsStore } from "../settings/store.ts";
import type { ConnectionManager } from "../connections/manager.ts";
import { ghStatus } from "../github/gh.ts";
import { readGitStatus } from "../workspace/git.ts";
import { locateGit, locateNode } from "../system/which.ts";
import { checkClaude } from "../agents/setup.ts";
import { codexStatus, probeCodex, readCodexVersion } from "../codex/status.ts";
import { listModels } from "../agy/locate.ts";
import { locateAgy, locateCodex } from "./chat.ts";
import { runDoctor, type DoctorProviderInfo, type DoctorReport } from "../system/doctor.ts";
import {
	createSkillDraft,
	discardSkillDraft,
	installSkillDraft,
	listAllSkills,
	previewSkillDraft,
	readInstalledSkill,
	removeInstalledSkill,
	saveInstalledSkill,
	syncSkillTargets,
	type SkillRoots,
	type SkillScope,
	type SkillTarget,
} from "../skills/manager.ts";

const isText = (value: unknown): value is string => typeof value === "string";
const isScope = (value: unknown): value is SkillScope => value === "user" || value === "vault" || value === "workspace";
const isTarget = (value: unknown): value is SkillTarget => value === "claude" || value === "agents";

export async function buildDoctorReport(
	store: SettingsStore,
	connections: ConnectionManager | undefined,
	fix: boolean,
): Promise<DoctorReport> {
	const agyPath = locateAgy();
	const [claude, codex, agyModels, gh] = await Promise.all([
		checkClaude().catch(() => ({ installed: false, loggedIn: false, detail: "check failed" })),
		codexStatus({ locate: locateCodex, version: readCodexVersion, probe: (p) => probeCodex(p) }).catch(() => ({
			available: false as const,
			reason: "codex-not-found" as const,
			models: [],
		})),
		agyPath ? listModels(agyPath).catch(() => []) : Promise.resolve([]),
		ghStatus.read().catch(() => null),
	]);
	const providers: readonly DoctorProviderInfo[] = [
		{
			id: "claude",
			label: "Claude Code",
			ready: claude.installed && claude.loggedIn,
			note: !claude.installed ? "not installed" : claude.loggedIn ? "" : "not signed in",
			modelCount: claude.installed && claude.loggedIn ? 4 : 0,
		},
		{
			id: "codex",
			label: "Codex (ChatGPT)",
			ready: codex.available,
			note: codex.available ? "" : (codex.reason ?? "not ready"),
			modelCount: codex.models.length,
		},
		{
			id: "agy",
			label: "Antigravity (Gemini)",
			ready: agyModels.length > 0,
			note: agyPath ? (agyModels.length > 0 ? "" : "not signed in") : "not installed",
			modelCount: agyModels.length,
		},
	];
	const allConnections = connections?.list() ?? [];
	const enabledConnections = connections?.enabled() ?? [];
	return runDoctor({
		fix,
		gitPath: locateGit(),
		nodePath: locateNode(),
		github: gh,
		providers,
		vaultPath: store.get().vaultPath ?? null,
		readVaultGit: (vault) => readGitStatus(vault),
		connections: {
			total: allConnections.length,
			enabled: enabledConnections.length,
		},
		homeDir: homedir(),
		tempDir: tmpdir(),
	});
}

export function registerSkillsIpc(
	store: SettingsStore,
	getWindow: () => BrowserWindow | null,
	connections?: ConnectionManager,
): () => void {
	const rootsFor = (workspaceId?: unknown): SkillRoots => {
		const s = store.get();
		const ws = isText(workspaceId)
			? s.workspaces.find((w) => w.id === workspaceId)
			: s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? s.workspaces[0];
		return {
			home: homedir(),
			userData: app.getPath("userData"),
			vaultPath: s.vaultPath ?? null,
			workspacePath: ws?.path ?? null,
		};
	};

	ipcMain.handle("skills:list", (_event, workspaceId?: unknown) => listAllSkills(rootsFor(workspaceId)));

	ipcMain.handle("skills:read", (_event, scope: unknown, name: unknown, workspaceId?: unknown) => {
		if (!isScope(scope) || !isText(name)) return { ok: false as const, reason: "Invalid skill lookup request." };
		return readInstalledSkill(rootsFor(workspaceId), scope, name);
	});

	ipcMain.handle("skills:create-draft", (_event, raw: unknown, workspaceId?: unknown) => {
		if (typeof raw !== "object" || raw === null) return { ok: false as const, reason: "Invalid draft request." };
		const r = raw as Record<string, unknown>;
		if (!isText(r["name"]) || !isText(r["description"]) || !isText(r["body"])) {
			return { ok: false as const, reason: "Skill draft needs name, description, and body." };
		}
		return createSkillDraft(rootsFor(workspaceId), {
			name: r["name"],
			description: r["description"],
			body: r["body"],
			overwrite: r["overwrite"] === true,
			preferVaultDrafts: r["preferVaultDrafts"] === true,
		});
	});

	ipcMain.handle("skills:preview-draft", (_event, name: unknown, workspaceId?: unknown) => {
		if (!isText(name)) return { ok: false as const, reason: "Invalid draft name." };
		return previewSkillDraft(rootsFor(workspaceId), name);
	});

	ipcMain.handle("skills:install-draft", (_event, raw: unknown, workspaceId?: unknown) => {
		if (typeof raw !== "object" || raw === null) return { ok: false as const, reason: "Invalid install request." };
		const r = raw as Record<string, unknown>;
		if (!isText(r["name"]) || !isText(r["digest"])) return { ok: false as const, reason: "Name and digest are required." };
		const scope = isScope(r["scope"]) ? r["scope"] : undefined;
		const targets = Array.isArray(r["targets"]) && r["targets"].every(isTarget) ? (r["targets"] as SkillTarget[]) : undefined;
		return installSkillDraft(rootsFor(workspaceId), {
			name: r["name"],
			digest: r["digest"],
			...(scope ? { scope } : {}),
			...(targets ? { targets } : {}),
		});
	});

	ipcMain.handle("skills:discard-draft", (_event, name: unknown, workspaceId?: unknown) => {
		if (!isText(name)) return { ok: false as const, reason: "Invalid draft name." };
		return discardSkillDraft(rootsFor(workspaceId), name);
	});

	ipcMain.handle("skills:sync", (_event, scope: unknown, name: unknown, workspaceId?: unknown) => {
		if (!isScope(scope) || !isText(name)) return { ok: false as const, reason: "Invalid sync request." };
		return syncSkillTargets(rootsFor(workspaceId), scope, name);
	});

	ipcMain.handle("skills:save", (_event, raw: unknown, workspaceId?: unknown) => {
		if (typeof raw !== "object" || raw === null) return { ok: false as const, reason: "Invalid save request." };
		const r = raw as Record<string, unknown>;
		if (!isScope(r["scope"]) || !isText(r["name"]) || !isText(r["description"]) || !isText(r["body"])) {
			return { ok: false as const, reason: "Scope, name, description, and body are required." };
		}
		const targets = Array.isArray(r["targets"]) && r["targets"].every(isTarget) ? (r["targets"] as SkillTarget[]) : undefined;
		return saveInstalledSkill(rootsFor(workspaceId), {
			scope: r["scope"],
			name: r["name"],
			description: r["description"],
			body: r["body"],
			...(targets ? { targets } : {}),
			overwrite: r["overwrite"] === true,
		});
	});

	ipcMain.handle("skills:remove", async (_event, scope: unknown, name: unknown, workspaceId?: unknown) => {
		if (!isScope(scope) || !isText(name)) return { ok: false as const, reason: "Invalid remove request." };
		const window = getWindow();
		const options = {
			type: "warning" as const,
			buttons: [`Move to ${trashName(process.platform)}`, "Cancel"],
			defaultId: 1,
			cancelId: 1,
			title: "Remove skill",
			message: `Remove procedural skill "${name}" (${scope})?`,
			detail: `Its folder will be moved to the ${trashName(process.platform)}.`,
		};
		const answer = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
		if (answer.response !== 0) return { ok: false as const, reason: "cancelled" };
		return removeInstalledSkill(rootsFor(workspaceId), scope, name, (p) => shell.trashItem(p));
	});

	ipcMain.handle("doctor:run", (_event, fix?: unknown) => buildDoctorReport(store, connections, fix === true));

	return () => {
		for (const ch of [
			"skills:list",
			"skills:read",
			"skills:create-draft",
			"skills:preview-draft",
			"skills:install-draft",
			"skills:discard-draft",
			"skills:sync",
			"skills:save",
			"skills:remove",
			"doctor:run",
		]) {
			ipcMain.removeHandler(ch);
		}
	};
}
