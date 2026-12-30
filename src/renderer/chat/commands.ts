import type { AgentKind, SlashCommandInfo } from "../../main/agents/registry.ts";
import { fuzzyScore } from "../../shared/fuzzy.ts";

/**
 * The `/` menu: the session's own commands (skills and vault commands
 * included) plus TeezAI's, which stand in for the CLI's interactive-only
 * ones. Pure, so the merge and the filter are tested without a window.
 */

export type CommandAction = "insert" | "clear" | "model" | "mode" | "effort" | "context" | "cost" | "resume" | "btw" | "orchestrator" | "plain" | "council" | "checkpoint" | "doctor" | "learn" | "rollback" | "worktree";

export type CommandItem = {
	readonly name: string;
	readonly description: string;
	readonly action: CommandAction;
	/** Only when there is one, e.g. "<question>". */
	readonly argumentHint?: string;
};

type TeezCommand = CommandItem & { readonly claudeOnly: boolean };

/** Sorted by name; the menu lists them in this order, ahead of the CLI's. */
const TEEZ_COMMANDS: readonly TeezCommand[] = [
	{ name: "btw", description: "Ask a side question without touching the chat", action: "btw", argumentHint: "<question>", claudeOnly: false },
	{ name: "checkpoint", description: "Save a workspace checkpoint you can roll back to", action: "checkpoint", argumentHint: "[label]", claudeOnly: false },
	{ name: "clear", description: "New chat tab with the same agent, model, mode and effort", action: "clear", claudeOnly: false },
	{ name: "context", description: "How full the context is, and the cost so far", action: "context", claudeOnly: true },
	{ name: "cost", description: "Session cost and turns", action: "cost", claudeOnly: true },
	{ name: "council", description: "Five advisors on any AI judge a decision (turns the chat into an Orchestrator)", action: "council", argumentHint: "<question>", claudeOnly: false },
	{ name: "doctor", description: "Check AI sign-ins, git/node/gh, vault, skills and temp hygiene", action: "doctor", claudeOnly: false },
	{ name: "effort", description: "Pick how hard the agent thinks", action: "effort", claudeOnly: false },
	{ name: "learn", description: "Distill this conversation into a reusable procedural skill draft", action: "learn", argumentHint: "[topic]", claudeOnly: false },
	{ name: "mode", description: "Pick what the agent may do on its own", action: "mode", claudeOnly: false },
	{ name: "model", description: "Pick the model", action: "model", claudeOnly: false },
	{ name: "orchestrator", description: "Make this chat a Teez Orchestrator (keeps the conversation; can start workers on any AI)", action: "orchestrator", claudeOnly: false },
	{ name: "plain", description: "Back to a plain chat (keeps the conversation)", action: "plain", claudeOnly: false },
	{ name: "resume", description: "Open Past sessions", action: "resume", claudeOnly: true },
	{ name: "rollback", description: "Open workspace checkpoints to preview diffs or roll back files", action: "rollback", claudeOnly: false },
	{ name: "worktree", description: "Open a new chat in an isolated git worktree branch", action: "worktree", argumentHint: "[name]", claudeOnly: false },
];

/**
 * A message that is nothing but "go orchestrator", "switch to orchestrator
 * mode", "orchestrator mode on" (or the same for plain chat) switches the role
 * instead of being sent. Whole message only, so a sentence that merely
 * mentions the Orchestrator still goes to the AI.
 */
const SAY_ORCHESTRATOR = /^(?:please\s+)?(?:(?:go|switch|turn|get|put\s+(?:it|this))\s+)?(?:(?:in|into|to|on)\s+)?(?:the\s+)?orch(?:estrator)?(?:\s+mode)?(?:\s+on)?[\s.!]*$/i;
const SAY_PLAIN = /^(?:please\s+)?(?:(?:go|switch|turn|get)\s+)?(?:back\s+)?(?:(?:in|into|to)\s+)?(?:a\s+)?(?:plain|normal)(?:\s+chat)?(?:\s+mode)?[\s.!]*$|^(?:orchestrator|orch)(?:\s+mode)?\s+off[\s.!]*$/i;

export function spokenRole(text: string): "orchestrator" | "plain" | null {
	const t = text.trim();
	if (t.length > 60) return null;
	if (SAY_ORCHESTRATOR.test(t)) return "orchestrator";
	if (SAY_PLAIN.test(t)) return "plain";
	return null;
}

function ownCommands(agent: AgentKind): CommandItem[] {
	return TEEZ_COMMANDS.filter((c) => agent === "claude" || !c.claudeOnly).map(({ claudeOnly: _, ...item }) => item);
}

/** CLI commands not offered: Remote Control is replaced by TeezOS Phone, which mirrors every PC chat. */
const HIDDEN: ReadonlySet<string> = new Set(["remote-control"]);

export function mergeCommands(cli: readonly SlashCommandInfo[], agent: AgentKind): CommandItem[] {
	const own = ownCommands(agent);
	if (agent !== "claude") return own;
	const taken = new Set([...own.map((c) => c.name), ...HIDDEN]);
	const rest = cli
		.filter((c) => !taken.has(c.name))
		.map((c): CommandItem => ({
			name: c.name,
			description: c.description,
			action: "insert",
			...(c.argumentHint ? { argumentHint: c.argumentHint } : {}),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
	return [...own, ...rest];
}

/** Best match first; ties keep the menu's order. An empty query is the whole list, unchanged. */
export function filterCommands(items: readonly CommandItem[], query: string): readonly CommandItem[] {
	if (!query.trim()) return items;
	return items
		.map((item, index) => ({ item, index, score: fuzzyScore(query, item.name) }))
		.filter((entry): entry is { item: CommandItem; index: number; score: number } => entry.score !== null)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((entry) => entry.item);
}

/**
 * A TeezAI command typed out in full and sent with Enter ("/btw why?",
 * "/clear"): it runs here instead of reaching the agent. Anything else —
 * CLI commands, plain text — returns null and is sent as written.
 */
export function teezCommand(text: string, agent: AgentKind): { readonly action: Exclude<CommandAction, "insert">; readonly argument: string } | null {
	const role = spokenRole(text);
	if (role) return { action: role, argument: "" };
	const match = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
	if (!match) return null;
	const command = ownCommands(agent).find((c) => c.name === match[1]);
	if (!command || command.action === "insert") return null;
	return { action: command.action, argument: (match[2] ?? "").trim() };
}
