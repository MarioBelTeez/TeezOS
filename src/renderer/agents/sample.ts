import { EMPTY_TREE, applyChatEvent, applyRuns, chatRootId, type AgentTree, type ChatMeta } from "./tree.ts";
import type { LeadLookup } from "./map-scenes.ts";

/**
 * Dev builds only: a populated tree for the window capture, so the Agents
 * view can be checked without a live chat. App.tsx calls it from its
 * `import.meta.env.DEV` block; production builds drop it with that block.
 */
export function sampleAgentTree(now: number): AgentTree {
	const meta: ChatMeta = { chatId: "sample", title: "Build TeezOS 0.3.8", agent: "claude", model: "opus" };
	const at = (secondsAgo: number): number => now - secondsAgo * 1000;
	const start = (toolUseId: string, name: string, input: Record<string, unknown>, parentToolUseId: string | null = null) =>
		({ kind: "tool-start", sessionId: "s", toolUseId, name, input, parentToolUseId }) as const;
	const end = (toolUseId: string, isError = false) => ({ kind: "tool-end", sessionId: "s", toolUseId, isError, content: "", parentToolUseId: null }) as const;

	let tree = applyChatEvent(EMPTY_TREE, meta, start("r0", "Read", { file_path: "docs/superpowers/specs/2026-10-10-teezai-0.3.0-design.md" }), at(240));
	tree = applyChatEvent(tree, meta, start("D", "Agent", { description: "Fix the flaky feed test" }), at(180));
	tree = applyChatEvent(tree, meta, end("D", true), at(110));
	tree = applyChatEvent(tree, meta, start("A", "Agent", { description: "Write the browser view", model: "sonnet" }), at(200));
	tree = applyChatEvent(tree, meta, start("a1", "Read", { file_path: "src/renderer/views/BrowserView.tsx" }, "A"), at(190));
	tree = applyChatEvent(tree, meta, { kind: "subagent-text", sessionId: "s", parentToolUseId: "A", text: "The tab strip needs its own store; splitting it out first." }, at(150));
	tree = applyChatEvent(tree, meta, start("B", "Agent", { description: "Review the URL rules" }, "A"), at(90));
	tree = applyChatEvent(tree, meta, start("b1", "Grep", { pattern: "isSafeUrl" }, "B"), at(80));
	tree = applyChatEvent(tree, meta, end("B"), at(40));
	tree = applyChatEvent(tree, meta, start("a2", "Edit", { file_path: "src/renderer/state/browser.ts" }, "A"), at(12));
	tree = applyChatEvent(tree, meta, start("G", "Bash", { command: 'agy -p "map every IPC channel and its validation" --model gemini-3.1-pro-high' }), at(70));
	tree = applyChatEvent(tree, meta, start("C", "Task", { subagent_type: "security-reviewer" }), at(30));
	tree = applyChatEvent(tree, meta, start("c1", "Read", { file_path: "src/main/browser/permissions.ts" }, "C"), at(5));

	const other: ChatMeta = { chatId: "sample-2", title: "Vault digest", agent: "agy", model: "gemini-3.8-flash-low" };
	tree = applyChatEvent(tree, other, start("o1", "view_file", { AbsolutePath: "C:/Users/user/TeezMind/Home.md" }), at(600));
	tree = applyChatEvent(tree, other, { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null }, at(540));

	// A Teez Orchestrator with workers of its own. One reports back a little after the capture starts, so the shot can catch it.
	const lead: ChatMeta = { chatId: "sample-lead", title: "Ship the 1.3 release", agent: "claude", model: "opus" };
	const worker = (id: string, title: string, agent: ChatMeta["agent"], model: string): ChatMeta => ({ chatId: `sample-worker-${id}`, title: `TeezAI › ${title}`, agent, model });
	const turnEnd = { kind: "turn-end", sessionId: "s", ok: true, text: "", durationMs: 1, numTurns: 1, costUsd: 0, context: null } as const;
	tree = applyChatEvent(tree, lead, start("L1", "Bash", { command: "teezos list" }), at(20));
	const phone = worker("1", "Rebuild the phone app's sign-in", "codex", "gpt-5.5-codex");
	tree = applyChatEvent(tree, phone, start("w1", "Edit", { file_path: "phone/app/src/pairing/sign-in.ts" }), at(170));
	const docs = worker("2", "Write the release notes", "claude", "sonnet");
	tree = applyChatEvent(tree, docs, start("w2", "Write", { file_path: "docs/release-1.3.md" }), at(150));
	tree = applyChatEvent(tree, docs, turnEnd, at(-6));
	const tests = worker("3", "Test the updater on a clean Windows install with no network", "claude", "haiku");
	tree = applyChatEvent(tree, tests, start("w3", "Bash", { command: "npx vitest run src/main/updates" }), at(140));
	tree = applyChatEvent(tree, tests, start("w3s", "Agent", { description: "Read the installer's log", model: "haiku" }), at(60));
	tree = applyChatEvent(tree, tests, start("w3g", "Grep", { pattern: "ERR_UPDATER" }, "w3s"), at(9));
	const icons = worker("4", "Redraw the tray icons", "agy", "gemini-3.8-flash-low");
	tree = applyChatEvent(tree, icons, start("w4", "view_file", { AbsolutePath: "C:/Users/user/TeezOS/build/icon.ico" }), at(120));
	tree = applyChatEvent(tree, icons, { kind: "run-error", sessionId: "s", reason: "x", message: "quota" }, at(50));
	const audit = worker("5", "Check the licences", "claude", "sonnet");
	tree = applyChatEvent(tree, audit, start("w5", "Read", { file_path: "THIRD-PARTY-NOTICES.md" }), at(100));
	tree = applyChatEvent(tree, audit, { kind: "turn-cancelled", sessionId: "s", durationMs: 1 }, at(70));

	return applyRuns(tree, [{ id: "sample-run", jobName: "Morning vault digest", status: "running", startedAt: at(95), finishedAt: null }], now);
}

/** Whose workers the sample's worker chats are; the app reads this from its open chats. */
export const sampleLeads: LeadLookup = Object.fromEntries(["1", "2", "3", "4", "5"].map((id) => [chatRootId(`sample-worker-${id}`), chatRootId("sample-lead")]));
