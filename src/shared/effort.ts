import type { AgentKind } from "../main/settings/store.ts";
import { parseApiModel } from "./model-providers.ts";

/**
 * How hard the agent thinks, per chat, beside the model and mode pickers.
 * Claude takes Claude Code's levels ("" sends none: the model's own default);
 * Claude Code runs a level the model lacks at the nearest one it has (Max
 * becomes High on a model without Max). Antigravity has four, which pick the
 * Gemini model's thinking variant and go to `agy --effort`.
 */

export const CLAUDE_EFFORTS = ["", "low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type AgyEffort = (typeof AGY_EFFORTS)[number];

/** Codex: the three levels every Codex model supports (some also offer xhigh, max, ultra). */
export const CODEX_EFFORTS = ["low", "medium", "high"] as const;
export type CodexEffortLevel = (typeof CODEX_EFFORTS)[number];
export type EffortOption = { readonly id: string; readonly label: string; readonly hint: string };

export const CLAUDE_EFFORT_OPTIONS: readonly EffortOption[] = [
	{ id: "", label: "Default", hint: "The model's own default" },
	{ id: "low", label: "Low", hint: "Fastest, fewest tokens" },
	{ id: "medium", label: "Medium", hint: "Balanced" },
	{ id: "high", label: "High", hint: "Thinks harder" },
	{ id: "xhigh", label: "Extra high", hint: "Harder still" },
	{ id: "max", label: "Max", hint: "Everything it has; uses the most of your limits" },
];

export const AGY_EFFORT_OPTIONS: readonly EffortOption[] = [
	{ id: "low", label: "Low", hint: "Fastest" },
	{ id: "medium", label: "Medium", hint: "Balanced" },
	{ id: "high", label: "High", hint: "Thinks harder" },
	{ id: "xhigh", label: "Extra high", hint: "Thinks hardest" },
];

export const CODEX_EFFORT_OPTIONS: readonly EffortOption[] = [
	{ id: "low", label: "Low", hint: "Fastest, uses the least of your ChatGPT limit" },
	{ id: "medium", label: "Medium", hint: "Balanced" },
	{ id: "high", label: "High", hint: "Thinks harder" },
];

export function effortOptions(agent: AgentKind): readonly EffortOption[] {
	if (agent === "claude") return CLAUDE_EFFORT_OPTIONS;
	return agent === "codex" ? CODEX_EFFORT_OPTIONS : AGY_EFFORT_OPTIONS;
}

export function isEffort(agent: AgentKind, value: unknown): value is string {
	if (typeof value !== "string") return false;
	const levels: readonly string[] = agent === "claude" ? CLAUDE_EFFORTS : agent === "codex" ? CODEX_EFFORTS : AGY_EFFORTS;
	return levels.includes(value);
}

/** A level as people read it, whichever agent reports it: "Extra high", or its own word when it is not one of ours. "" for none. */
export function effortName(effort: string): string {
	if (!effort) return "";
	return CLAUDE_EFFORT_OPTIONS.find((o) => o.id === effort)?.label ?? effort.charAt(0).toUpperCase() + effort.slice(1);
}

/** A Gemini model's thinking variant, which its id ends in ("gemini-3.1-pro-high"). */
export function effortOfModel(model: string): string {
	return /-(low|medium|high|xhigh)$/.exec(model)?.[1] ?? "";
}

/** The level a chat works at: what its agent reports, else what was picked. "" when neither says. */
export function effortInUse(chat: { readonly agent: AgentKind; readonly model: string; readonly effort: string; readonly reportedEffort?: string | null }): string {
	if (chat.agent === "claude") return chat.reportedEffort ?? chat.effort;
	if (chat.agent === "agy") return effortOfModel(chat.model) || chat.effort;
	// An API model takes no effort (codex/session.ts).
	return parseApiModel(chat.model) ? "" : chat.effort;
}

export function effortLabel(agent: AgentKind, effort: string): string {
	return effortOptions(agent).find((o) => o.id === effort)?.label ?? (effort || "Default");
}
