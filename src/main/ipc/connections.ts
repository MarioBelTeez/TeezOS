import { ipcMain, shell } from "electron";
import { canInstall, findTool, installTool, type ToolHost } from "../connections/tools.ts";
import { REGISTRY_URL, parseRegistry, type RegistryEntry } from "../../shared/registry.ts";
import { PRESETS, type Connection, type Preset } from "../../shared/connections.ts";
import type { ConnectionManager, SecretsAccess } from "../connections/manager.ts";
import type { SecretStore } from "../settings/secrets.ts";

/**
 * Settings → Connections over IPC. Keys go one way: the window may set or
 * clear them, and is only ever told which are set.
 */

export type ConnectionView = Connection & { readonly keysSet: readonly string[]; readonly signedIn: boolean; readonly installed: boolean; readonly canInstall: boolean };
export type RegistryResult = { readonly ok: boolean; readonly entries: readonly RegistryEntry[]; readonly error?: string };
export type ConnectionsState = { readonly connections: readonly ConnectionView[]; readonly presets: readonly Preset[] };

/** One encrypted entry per connection, holding its keys as JSON. */
export function connectionSecrets(store: SecretStore): SecretsAccess {
	const name = (id: string) => `connection:${id}` as const;
	return {
		get: (id) => {
			const raw = store.get(name(id));
			if (!raw) return {};
			try {
				const parsed: unknown = JSON.parse(raw);
				if (typeof parsed !== "object" || parsed === null) return {};
				return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string"));
			} catch {
				return {};
			}
		},
		set: (id, values) => {
			if (Object.keys(values).length === 0) store.delete(name(id));
			else store.set(name(id), JSON.stringify(values));
		},
		remove: (id) => store.delete(name(id)),
	};
}

const isText = (v: unknown): v is string => typeof v === "string";

export function registerConnectionsIpc(manager: ConnectionManager, host: ToolHost): void {
	const state = (): ConnectionsState => ({
		connections: manager.list().map((c) => ({ ...c, keysSet: manager.keysSet(c.id), signedIn: manager.signedIn(c.id), installed: findTool(c.preset, host) !== null, canInstall: canInstall(c.preset, host) })),
		presets: PRESETS,
	});
	ipcMain.handle("connections:list", () => state());
	ipcMain.handle("connections:save", (_event, raw: unknown, secrets: unknown) => {
		const values: Record<string, string> = {};
		if (typeof secrets === "object" && secrets !== null) {
			for (const [key, value] of Object.entries(secrets)) if (isText(value) && value.length <= 4096) values[key] = value;
		}
		try {
			const saved = manager.save(raw, values);
			return "error" in saved ? { ok: false, error: saved.error, state: state() } : { ok: true, state: state() };
		} catch (cause) {
			return { ok: false, error: cause instanceof Error ? cause.message : "Could not save.", state: state() };
		}
	});
	ipcMain.handle("connections:remove", (_event, id: unknown) => {
		if (isText(id)) manager.remove(id);
		return state();
	});
	ipcMain.handle("connections:test", (_event, id: unknown) => (isText(id) ? manager.test(id) : { text: "No connection.", failed: true }));
	ipcMain.handle("connections:sign-in", async (_event, id: unknown) => {
		if (!isText(id)) return { text: "No connection.", failed: true, state: state() };
		// The address comes from the service: only https goes to the browser.
		const answer = await manager.signIn(id, (url) => {
			if (url.protocol !== "https:") throw new Error("The service gave a sign-in address that is not https.");
			void shell.openExternal(url.toString());
		});
		return { ...answer, state: state() };
	});
	ipcMain.handle("connections:install", async (_event, id: unknown) => {
		const connection = manager.list().find((c) => c.id === id);
		if (!connection) return { text: "No connection.", failed: true, state: state() };
		try {
			await installTool(connection.preset, host);
			// It may have been removed or changed during the download.
			const current = manager.list().find((c) => c.id === connection.id);
			if (current) manager.save({ ...current, enabled: true });
			return { text: "Installed.", failed: false, state: state() };
		} catch (cause) {
			return { text: cause instanceof Error ? cause.message : "Could not install it.", failed: true, state: state() };
		}
	});
	ipcMain.handle("connections:registry", (_event, query: unknown) => searchRegistry(isText(query) ? query.trim().slice(0, 100) : ""));
}

/** Only the search words leave the PC. */
async function searchRegistry(query: string): Promise<RegistryResult> {
	if (!query) return { ok: true, entries: [] };
	try {
		const response = await fetch(`${REGISTRY_URL}?search=${encodeURIComponent(query)}&version=latest&limit=50`, { signal: AbortSignal.timeout(15_000) });
		if (!response.ok) return { ok: false, entries: [], error: `The registry answered ${response.status}.` };
		return { ok: true, entries: parseRegistry(await response.json()) };
	} catch {
		return { ok: false, entries: [], error: "Could not reach the registry." };
	}
}
