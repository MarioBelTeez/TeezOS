import { useMemo } from "react";
import { create } from "zustand";
import { friendlyModel } from "../../shared/model-names.ts";
import type { ModelProvider } from "../../shared/model-providers.ts";
import { CLAUDE_CHOICES, modelChoices, modelLabelOf, providerChoices, type ModelChoice } from "../../shared/models.ts";

/**
 * What the agents on this machine can do: whether Antigravity is installed
 * and which models each AI offers. Claude's come from the installed Claude
 * Code (its own list and names), with built-in aliases until it answers.
 */

export type AgyModel = { readonly id: string; readonly label: string };

export type Usage = {
	readonly status: string;
	readonly window: string;
	readonly resetsAt: number;
	readonly seenAt: number;
};

type AgentsState = {
	readonly usage: Usage | null;
	readonly setUsage: (usage: Usage) => void;
	readonly agyAvailable: boolean;
	readonly agyModels: readonly AgyModel[];
	readonly codexAvailable: boolean;
	/** Why Codex can't run, when it can't (shown in Settings and on a Codex chat's card). */
	readonly codexReason: "codex-not-found" | "codex-logged-out" | "codex-unsupported" | null;
	readonly codexModels: readonly AgyModel[];
	/** From Claude Code itself once it has answered; the built-in fallback until then. */
	readonly claudeModels: readonly ModelChoice[];
	/** Local and API providers (Settings → Local & API models). */
	readonly providers: readonly ModelProvider[];
	readonly setProviders: (providers: readonly ModelProvider[]) => void;
	readonly load: () => Promise<void>;
};

export const useAgents = create<AgentsState>((set) => ({
	usage: null,
	setUsage: (usage) => set({ usage }),
	agyAvailable: false,
	agyModels: [],
	codexAvailable: false,
	codexReason: null,
	codexModels: [],
	claudeModels: CLAUDE_CHOICES,
	providers: [],
	setProviders: (providers) => set({ providers }),
	load: async () => {
		void window.teez.agents
			.providers?.()
			.then((state) => set({ providers: state.providers }))
			.catch(() => undefined);
		// Claude's list comes on its own: it can take a few seconds and must not hold up the others.
		void window.teez.agents
			.claudeModels?.()
			.then((claudeModels) => {
				if (claudeModels.length > 0) set({ claudeModels });
			})
			.catch(() => undefined);
		const [agy, codex] = await Promise.all([
			window.teez.agents.agyStatus(),
			window.teez.agents.codexStatus().catch(() => ({ available: false, reason: "codex-not-found" as const, models: [] })),
		]);
		set({
			agyAvailable: agy.available,
			agyModels: agy.models,
			codexAvailable: codex.available,
			codexReason: codex.available ? null : (codex.reason ?? "codex-not-found"),
			codexModels: codex.models,
		});
	},
}));

/**
 * Claude's choices plus the Gemini families Antigravity lists now. Derived
 * here rather than in a selector: a selector returning a fresh array on every
 * call makes zustand re-render forever (React #185).
 */
export function useModelChoices(): readonly ModelChoice[] {
	const agyModels = useAgents((s) => s.agyModels);
	const codexModels = useAgents((s) => s.codexModels);
	const claudeModels = useAgents((s) => s.claudeModels);
	const providers = useAgents((s) => s.providers);
	return useMemo(() => [...modelChoices(agyModels, codexModels, claudeModels), ...providerChoices(providers)], [agyModels, codexModels, claudeModels, providers]);
}

/** The name of the model an agent runs on. A subagent reports a full id ("claude-haiku-5-5"), which no choice lists. */
export function agentModelLabel(model: string, choices: readonly ModelChoice[]): string {
	const label = modelLabelOf(model, choices);
	return label === model && model.startsWith("claude-") ? friendlyModel(model, "claude") : label;
}

/** A model id as people read it: "Opus 5.5", "Gemini 3.8 Flash", or the id itself when unknown. */
export function useModelLabel(model: string): string {
	const choices = useModelChoices();
	return agentModelLabel(model, choices);
}
