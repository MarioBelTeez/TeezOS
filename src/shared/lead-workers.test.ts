import { describe, expect, it } from "vitest";
import { DEFAULT_MODULES, normalizeModules } from "./modules.ts";
import { formatManifest } from "./orchestrator.ts";

describe("Lead workers setting", () => {
	it("defaults to every AI and keeps only booleans", () => {
		expect(DEFAULT_MODULES.chat.leadWorkers).toEqual({ claude: true, codex: true, agy: true });
		expect(normalizeModules({ chat: { leadWorkers: { claude: false, codex: "no" } } }, []).chat.leadWorkers).toEqual({ claude: false, codex: true, agy: true });
	});

	it("tells the Lead which AIs are off for workers", () => {
		const text = formatManifest({
			providers: [{ id: "claude", ready: true, allowed: false, note: "", models: [] }],
			claudeUsage: null,
			agyUsage: null,
			workspaces: [],
			leadWorkspace: "",
			workers: [],
		});
		expect(text).toContain("claude · Claude Code: ready; the user turned it off for workers, do not spawn it");
	});
});
