import type { AgentKind } from "../../main/agents/registry.ts";
import { parseApiModel } from "../../shared/model-providers.ts";
import { CLAUDE_CHOICES, choiceOf, type ModelChoice } from "../../shared/models.ts";

/** What the composer row's role and model pickers read. Pure, so it can be tested. */

export const ROLE_OPTIONS: readonly { readonly id: "lead" | "plain"; readonly label: string; readonly hint: string }[] = [
	{ id: "lead", label: "Orchestrator", hint: "splits the work across your AIs" },
	{ id: "plain", label: "Plain chat", hint: "one AI, no workers" },
];

export function roleLabel(chat: { readonly lead?: boolean } | null): string {
	return chat?.lead ? "Orchestrator" : "Plain chat";
}

/**
 * What the current chat runs on. A model id no longer offered (an old
 * setting, a Gemini Antigravity has dropped) shows as itself.
 */
export function modelLabel(chat: { readonly agent: AgentKind; readonly model: string; readonly lead?: boolean } | null, choices: readonly ModelChoice[] = CLAUDE_CHOICES): string {
	if (!chat) return CLAUDE_CHOICES[0]?.label ?? "";
	const choice = choiceOf(chat.agent, chat.model, choices);
	return choice ? choice.label : parseApiModel(chat.model)?.model ?? (chat.model || "Default");
}
