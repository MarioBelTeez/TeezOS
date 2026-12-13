import { ipcMain } from "electron";
import { PRESETS, type Connection, type Preset } from "../../shared/connections.ts";
import type { ConnectionManager, SecretsAccess } from "../connections/manager.ts";
import type { SecretStore } from "../settings/secrets.ts";

/**
 * Settings → Connections over IPC. Keys go one way: the window may set or
 * clear them, and is only ever told which are set.
 */

export type ConnectionView = Connection & { readonly keysSet: readonly string[] };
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

export function registerConnectionsIpc(manager: ConnectionManager): void {
	const state = (): ConnectionsState => ({
		connections: manager.list().map((c) => ({ ...c, keysSet: manager.keysSet(c.id) })),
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
}
