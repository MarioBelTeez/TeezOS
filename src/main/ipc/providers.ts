import { ipcMain } from "electron";
import { PROVIDER_PRESETS, type ModelProvider, type ProviderPreset } from "../../shared/model-providers.ts";
import type { KeyAccess, ProviderManager } from "../providers/manager.ts";
import type { SecretStore } from "../settings/secrets.ts";

/** Settings → Local & API models over IPC. Keys go one way: set or cleared, never read back. */

export type ProviderView = ModelProvider & { readonly keySet: boolean };
export type ProvidersState = { readonly providers: readonly ProviderView[]; readonly presets: readonly ProviderPreset[] };

export function providerKeys(store: SecretStore): KeyAccess {
	return {
		get: (id) => store.get(`provider:${id}`),
		set: (id, value) => store.set(`provider:${id}`, value),
		remove: (id) => {
			if (store.has(`provider:${id}`)) store.delete(`provider:${id}`);
		},
	};
}

const isText = (v: unknown): v is string => typeof v === "string";

export function registerProvidersIpc(manager: ProviderManager): void {
	const state = (): ProvidersState => ({ providers: manager.list().map((p) => ({ ...p, keySet: manager.hasKey(p.id) })), presets: PROVIDER_PRESETS });
	ipcMain.handle("providers:list", () => state());
	ipcMain.handle("providers:save", (_event, raw: unknown, key: unknown) => {
		try {
			const saved = manager.save(raw, isText(key) && key.length <= 4096 ? key : undefined);
			return "error" in saved ? { ok: false, error: saved.error, state: state() } : { ok: true, state: state() };
		} catch (cause) {
			return { ok: false, error: cause instanceof Error ? cause.message : "Could not save.", state: state() };
		}
	});
	ipcMain.handle("providers:remove", (_event, id: unknown) => {
		if (isText(id)) manager.remove(id);
		return state();
	});
	ipcMain.handle("providers:test", (_event, id: unknown) => (isText(id) ? manager.test(id) : { ok: false, text: "No provider.", models: [] }));
}
