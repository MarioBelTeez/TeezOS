import type { AgentKind } from "../../main/agents/registry.ts";
import type { WorkerWorktree } from "../../shared/orchestrator.ts";
import type { Chat } from "../state/chats.ts";

/**
 * The chat tabs of each workspace, remembered so closing and reopening TeezOS
 * brings them back: which session, with which model and mode, in which order,
 * and which one was in front. The conversations themselves stay where each AI
 * keeps them. Per PC (localStorage): the sessions are on this PC too.
 */

export type SavedTab = {
	/** "" for a chat with nothing sent yet. */
	readonly sessionId: string;
	readonly agent: AgentKind;
	readonly model: string;
	readonly permission: string;
	readonly effort: string;
	readonly title: string;
	readonly lead?: boolean;
	/** Was opened by an Orchestrator; comes back as an ordinary tab. */
	readonly worker?: boolean;
	/** Isolated git worktree checkout if this chat tab ran inside one. */
	readonly worktree?: WorkerWorktree;
};
export type SavedTabs = { readonly tabs: readonly SavedTab[]; /** The tab in front. */ readonly active: number };

const KEY = "teezos.openTabs";
const MAX_TABS = 24;
const AGENTS: readonly unknown[] = ["claude", "agy", "codex"];

/** What to remember of a workspace's tabs, in order. Empty chats are dropped, except the one in front. */
export function tabsToSave(chats: Readonly<Record<string, Chat>>, order: readonly string[], active: string | undefined): SavedTabs {
	const kept = order.flatMap((id) => {
		const chat = chats[id];
		return chat && (chat.sessionId || id === active) ? [chat] : [];
	});
	return {
		tabs: kept.map((c) => ({
			sessionId: c.sessionId,
			agent: c.agent,
			model: c.model,
			permission: c.permission,
			effort: c.effort,
			title: c.title,
			...(c.lead ? { lead: true } : {}),
			...(c.byLead ? { worker: true } : {}),
			...(c.worktree ? { worktree: c.worktree } : {}),
		})),
		active: Math.max(0, kept.findIndex((c) => c.chatId === active)),
	};
}

function parseWorktree(raw: unknown): WorkerWorktree | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const r = raw as Record<string, unknown>;
	if (typeof r["id"] !== "string" || typeof r["branch"] !== "string" || typeof r["path"] !== "string") return undefined;
	if (!r["id"] || !r["branch"] || !r["path"]) return undefined;
	return { id: r["id"], branch: r["branch"], path: r["path"] };
}

function parseTab(raw: unknown): SavedTab | null {
	if (typeof raw !== "object" || raw === null) return null;
	const r = raw as Record<string, unknown>;
	const texts = [r["sessionId"], r["model"], r["permission"], r["effort"], r["title"]];
	if (!AGENTS.includes(r["agent"]) || !texts.every((t) => typeof t === "string")) return null;
	const [sessionId, model, permission, effort, title] = texts as [string, string, string, string, string];
	const worktree = parseWorktree(r["worktree"]);
	return {
		sessionId,
		agent: r["agent"] as AgentKind,
		model,
		permission,
		effort,
		title: title || "New chat",
		...(r["lead"] === true ? { lead: true } : {}),
		...(r["worker"] === true ? { worker: true } : {}),
		...(worktree ? { worktree } : {}),
	};
}

/** One workspace's saved tabs, checked; null when there are none. */
export function parseSavedTabs(raw: unknown): SavedTabs | null {
	if (typeof raw !== "object" || raw === null) return null;
	const { tabs: list, active } = raw as { tabs?: unknown; active?: unknown };
	const parsed = (Array.isArray(list) ? list : []).map(parseTab);
	const front = typeof active === "number" ? parsed[active] : null;
	const tabs = parsed.filter((t): t is SavedTab => t !== null).slice(-MAX_TABS);
	return tabs.length > 0 ? { tabs, active: front ? Math.max(0, tabs.indexOf(front)) : 0 } : null;
}

function readAll(): Record<string, unknown> {
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
		return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

export function readSavedTabs(workspaceId: string): SavedTabs | null {
	return parseSavedTabs(readAll()[workspaceId]);
}

/** What was last written per workspace: streaming changes the chats many times a second, the tabs hardly ever. */
const written = new Map<string, string>();

export function writeSavedTabs(workspaceId: string, tabs: SavedTabs): void {
	const text = JSON.stringify(tabs);
	if (written.get(workspaceId) === text) return;
	try {
		localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [workspaceId]: tabs }));
		written.set(workspaceId, text);
	} catch {
		// Storage unavailable: the tabs are simply not remembered.
	}
}
