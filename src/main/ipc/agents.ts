import { ipcMain, shell } from "electron";
import {
	installEcc,
	installFeedTools,
	installGhCli,
	installProvider,
	loginProvider,
	readExtrasStatus,
	readProviderStatuses,
	type ProviderId,
} from "../agents/setup.ts";
import { ghStatus } from "../github/gh.ts";

function asProvider(value: unknown): ProviderId | null {
	return value === "claude" || value === "codex" || value === "agy" ? value : null;
}

export function registerAgentsIpc(): void {
	ipcMain.handle("agents:setup-status", () => readProviderStatuses());
	ipcMain.handle("agents:setup-login", async (_event, id: unknown) => {
		const provider = asProvider(id);
		if (!provider) return { ok: false, error: "Unknown AI provider." };
		return loginProvider(provider);
	});
	ipcMain.handle("agents:setup-install", async (_event, id: unknown) => {
		const provider = asProvider(id);
		if (!provider) return { ok: false, error: "Unknown AI provider." };
		return installProvider(provider);
	});
	ipcMain.handle("agents:open-external", async (_event, url: unknown) => {
		if (typeof url === "string" && /^https:\/\//i.test(url)) {
			await shell.openExternal(url);
		}
	});
	ipcMain.handle("agents:extras-status", () => readExtrasStatus());
	ipcMain.handle("agents:install-ecc", () => installEcc());
	ipcMain.handle("agents:install-feed-tools", () => installFeedTools());
	// GitHub CLI: who gh is signed in as (never the token), and a one-click install.
	ipcMain.handle("github:status", (_event, force: unknown) => ghStatus.read(force === true));
	ipcMain.handle("github:install", async () => {
		const result = await installGhCli();
		await ghStatus.invalidate();
		return result;
	});
}
