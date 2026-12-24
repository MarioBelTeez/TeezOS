import type { AgentKind } from "../main/agents/registry.ts";
import { apiModelId, parseApiModel, type ModelProvider } from "./model-providers.ts";

/**
 * The models the composer offers, in one place. Claude uses Claude Code's
 * aliases, which always mean the newest of that family, so its two choices
 * are fixed. Gemini comes from Antigravity's own list (`agy models`), which
 * changes as Google adds and retires models: one choice per family, its ids
 * carrying a thinking level suffix filled in from the Antigravity effort
 * setting.
 */

export type Effort = "low" | "medium" | "high" | "xhigh";
export type ModelChoice = { readonly id: string; readonly label: string; readonly agent: AgentKind; /** The local or API provider it comes from; none for a plan's own model. */ readonly provider?: string };
/** A model as `agy models` lists it. */
export type ListedModel = { readonly id: string; readonly label: string };

/**
 * Used only until Claude Code has said what it offers (see `claudeChoicesFrom`),
 * or when it can't be asked. No version numbers: an alias means whatever the
 * installed Claude Code maps it to, so a number here would go stale.
 */
export const CLAUDE_CHOICES: readonly ModelChoice[] = [
	{ id: "opus", label: "Opus", agent: "claude" },
	{ id: "sonnet", label: "Sonnet", agent: "claude" },
	{ id: "haiku", label: "Haiku", agent: "claude" },
	{ id: "fable", label: "Fable", agent: "claude" },
];

/** A row of Claude Code's own model list (the SDK's `supportedModels()`). */
export type ClaudeModelRow = { readonly value: string; readonly displayName: string; readonly resolvedModel?: string };

const isAlias = (id: string): boolean => !id.startsWith("claude-");

/**
 * The Claude models to offer, from Claude Code's list. It puts the current
 * models first (the family aliases, plus any newer explicit model it lists
 * among them) and older ones after the last alias; those are left out. Labels
 * are Claude Code's own ("Opus 5.6"), so they follow its updates. An empty or
 * unreadable list gives the fallback.
 */
export function claudeChoicesFrom(rows: readonly ClaudeModelRow[] | null | undefined): readonly ModelChoice[] {
	if (!rows || rows.length === 0) return CLAUDE_CHOICES;
	const usable = rows.filter((r) => typeof r.value === "string" && r.value && r.value !== "default" && typeof r.displayName === "string");
	let lastAlias = -1;
	usable.forEach((r, i) => {
		if (isAlias(r.value)) lastAlias = i;
	});
	const current = lastAlias >= 0 ? usable.slice(0, lastAlias + 1) : usable.slice(0, 4);
	const seen = new Set<string>();
	const choices: ModelChoice[] = [];
	for (const r of current) {
		if (seen.has(r.value)) continue;
		seen.add(r.value);
		choices.push({ id: r.value, label: r.displayName.trim() || r.value, agent: "claude" });
	}
	return choices.length > 0 ? choices : CLAUDE_CHOICES;
}

const LEVEL_SUFFIX = /-(?:low|medium|high|xhigh|thinking)$/;
const LEVEL_LABEL = /\s*\((?:low|medium|high|xhigh|extra\s+high|thinking)\)$/i;
const EFFORT_SUFFIX = /-(low|medium|high|xhigh)$/;

/** "gemini-3.8-flash-high" → "gemini-3.8-flash"; an id without a level is its own family. */
export function geminiFamily(id: string): string {
	return id.replace(LEVEL_SUFFIX, "");
}

/** The trailing effort level encoded in a model id, or null when the id carries no effort suffix. */
export function effortOfModelId(model: string): Effort | null {
	const match = EFFORT_SUFFIX.exec(model);
	return match ? (match[1] as Effort) : null;
}

/**
 * One choice per Gemini and Claude family Antigravity lists, in its order (it lists the
 * newest first).
 */
export function geminiChoices(available: readonly ListedModel[]): ModelChoice[] {
	const choices: ModelChoice[] = [];
	for (const model of available) {
		if (!model.id.startsWith("gemini-") && !model.id.startsWith("claude-")) continue;
		// Antigravity's own "Orchestrator" models are left out, so they are not confused with Teez Orchestrator (the role picker).
		if (/orchestrator/i.test(model.id) || /orchestrator/i.test(model.label)) continue;
		const id = geminiFamily(model.id);
		if (choices.some((c) => c.id === id)) continue;
		choices.push({ id, label: model.label.replace(LEVEL_LABEL, ""), agent: "agy" });
	}
	return choices;
}

/** Everything the model picker offers: Claude first, then Gemini. */
export function modelChoices(available: readonly ListedModel[], codex: readonly ListedModel[] = [], claude: readonly ModelChoice[] = CLAUDE_CHOICES): ModelChoice[] {
	return [...claude, ...geminiChoices(available), ...codex.map((m) => ({ id: m.id, label: m.label, agent: "codex" as const }))];
}

const FALLBACK: Readonly<Record<Effort, readonly Effort[]>> = {
	low: ["low", "medium", "high", "xhigh"],
	medium: ["medium", "high", "low", "xhigh"],
	high: ["high", "xhigh", "medium", "low"],
	xhigh: ["xhigh", "high", "medium", "low"],
};

export function agyModelId(family: string, effort: Effort, available: readonly string[]): string | null {
	for (const level of FALLBACK[effort]) {
		const id = `${family}-${level}`;
		if (available.includes(id)) return id;
	}
	if (available.includes(family)) return family;
	if (available.includes(`${family}-thinking`)) return `${family}-thinking`;
	return null;
}

/**
 * The choice a chat's model belongs to, among `choices` (see `modelChoices`).
 * Undefined for a model no longer offered (an old setting, a Gemini Antigravity
 * has dropped): callers show its raw id.
 */
export function choiceOf(agent: AgentKind, model: string, choices: readonly ModelChoice[] = CLAUDE_CHOICES): ModelChoice | undefined {
	if (agent === "claude") return choices.find((c) => c.agent === "claude" && c.id === (model || "opus"));
	if (!model) return undefined;
	if (agent === "codex") return choices.find((c) => c.agent === "codex" && c.id === model);
	const family = geminiFamily(model);
	return choices.find((c) => c.agent === "agy" && c.id === family);
}

/** The pinned models of the user's local and API providers. They run on the codex agent. */
export function providerChoices(providers: readonly ModelProvider[]): ModelChoice[] {
	return providers.flatMap((p) => p.models.map((m) => ({ id: apiModelId(p.id, m.id), label: m.label, agent: "codex" as const, provider: p.name })));
}

export function modelForChoice(choice: ModelChoice, effort: Effort, available: readonly string[]): string | null {
	return choice.agent === "agy" ? agyModelId(choice.id, effort, available) : choice.id;
}

/** "opus" → "Opus 5.5", "gemini-3.8-flash-high" → "Gemini 3.8 Flash"; anything else as it came. */
export function modelLabelOf(model: string, choices: readonly ModelChoice[]): string {
	const choice = choices.find((c) => (c.agent === "agy" ? geminiFamily(model) === c.id : model === c.id));
	return choice?.label ?? parseApiModel(model)?.model ?? model;
}

/** A select's options, plus the saved value as itself when it is no longer among them. */
export function withCurrentOption<T extends { readonly id: string; readonly label: string }>(
	options: readonly T[],
	current: string,
): readonly (T | { readonly id: string; readonly label: string })[] {
	return options.some((o) => o.id === current) ? options : [...options, { id: current, label: current }];
}

/**
 * The Gemini model to switch to when a chat's effort changes: the same family
 * at the new thinking level (or the nearest one Antigravity has). Null when
 * nothing changes: already that variant, a model without levels, or none listed.
 */
export function geminiAtEffort(model: string, effort: Effort, available: readonly string[]): string | null {
	if (!model || (!model.startsWith("gemini-") && !model.startsWith("claude-"))) return null;
	const id = agyModelId(geminiFamily(model), effort, available);
	return id && id !== model ? id : null;
}
