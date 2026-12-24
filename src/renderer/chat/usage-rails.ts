import type { AgentKind } from "../../main/agents/registry.ts";
import type { AgyUsage, ClaudeUsage, CodexUsage, UsageWindow } from "../../shared/usage.ts";

/**
 * The usage panel right of the composer: two vertical bars per AI (5-hour,
 * week) and this chat's context. Only the pure parts live here, so they can be
 * tested: whether there is room, which window each bar shows, how a reset time
 * reads, which colour a bar takes. `limitRows` still feeds the Feed view.
 */

/** The right side needs this much free space beside the composer (the panel's widest, ~270 px, plus the gap), or the panel hides. */
export const RAIL_MIN_SPACE = 300;
/** Past this a rail stops growing; a very wide window keeps it compact. */
export const RAIL_MAX_WIDTH = 280;
/** Space kept between a rail and the composer. */
export const RAIL_GAP = 24;

const MINUTE = 60_000;

/** "2h 14m", "3d 4h", "14m", "now"; null when the time is unknown. */
export function formatCountdown(resetsAt: number | null, now: number): string | null {
	const long = formatResetsIn(resetsAt, now);
	return long === null ? null : long.replace(/^resets (in )?/, "");
}

/**
 * The local clock time a window resets at: "21:40" when it is within a day,
 * else the weekday with it, "Thu 10:00". Null when the time is unknown.
 */
export function formatResetAt(resetsAt: number | null, now: number): string | null {
	if (resetsAt === null) return null;
	const at = new Date(resetsAt);
	const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
	if (resetsAt - now < 24 * 60 * MINUTE) return time;
	return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][at.getDay()]} ${time}`;
}

/** "resets in 2h 14m", "resets in 3d 4h", "resets in 14m"; null when the time is unknown. */
export function formatResetsIn(resetsAt: number | null, now: number): string | null {
	if (resetsAt === null) return null;
	const ms = resetsAt - now;
	if (ms <= 0) return "resets now";
	// Rounded up: a window resetting in 20 seconds still has a minute to go, never "0m".
	const minutes = Math.ceil(ms / MINUTE);
	const days = Math.floor(minutes / (24 * 60));
	const hours = Math.floor((minutes % (24 * 60)) / 60);
	const rest = minutes % 60;
	if (days > 0) return `resets in ${days}d${hours ? ` ${hours}h` : ""}`;
	if (hours > 0) return `resets in ${hours}h${rest ? ` ${rest}m` : ""}`;
	return `resets in ${rest}m`;
}

export function formatPct(pct: number): string {
	return `${Math.round(pct)}%`;
}

export type BarTone = "normal" | "warn" | "hot";

/** Red as usual, amber from 75 %, glowing red-hot from 90 %. */
export function barTone(pct: number): BarTone {
	if (pct >= 90) return "hot";
	if (pct >= 75) return "warn";
	return "normal";
}

/**
 * How wide each rail is, given the composer row's width and the composer's;
 * null when either side has less than `RAIL_MIN_SPACE` free (they never overlap the composer).
 */
export function railLayout(rowWidth: number, composerWidth: number): { readonly width: number; readonly gap: number } | null {
	const free = (rowWidth - composerWidth) / 2;
	if (!(free >= RAIL_MIN_SPACE)) return null;
	return { width: Math.min(RAIL_MAX_WIDTH, free - RAIL_GAP), gap: RAIL_GAP };
}

/** Space kept on each side of the usage line inside the composer's bar. */
export const INLINE_GAP = 12;

export type UsagePlacement = "rails" | "inline" | "inline-active" | "strip";

/**
 * Where the plan limits go, from widths measured in the window (never the
 * screen size or its scaling, which say nothing about how wide the chat is):
 *
 *  - "rails": panels beside the composer, when both sides have RAIL_MIN_SPACE
 *    free. Only a chat wider than about 1800 px (the 1180 px composer plus two
 *    300 px sides) gets them, so a maximised 1920 window, or a 2560 one at
 *    125 % with the side panels open, never did;
 *  - "inline": one compact line in the composer's own bar, in the gap between
 *    the pickers and the buttons, when every AI that reports fits there;
 *  - "inline-active": the same with only this chat's AI, when all of them do not;
 *  - "strip": a single line under the composer, the last resort of a narrow chat.
 *
 * Inline costs no height at all, which is the point: the limits used to
 * push the composer up a line on most windows.
 */
export function usagePlacement(rails: boolean, spaceWidth: number, inlineWidth: number, activeWidth: number): UsagePlacement {
	if (rails) return "rails";
	const room = spaceWidth - 2 * INLINE_GAP;
	if (inlineWidth > 0 && inlineWidth <= room) return "inline";
	if (activeWidth > 0 && activeWidth <= room) return "inline-active";
	return "strip";
}

/**
 * The weekly share of the model this chat runs on: Opus (Claude Code's
 * default) or Sonnet. A per-model row naming the family stands in when the
 * plan reports no window of its own for it.
 */
export function weeklyShare(usage: ClaudeUsage, agent: AgentKind, model: string): { readonly label: string; readonly window: UsageWindow } | null {
	if (agent !== "claude") return null;
	const id = (model || "opus").toLowerCase();
	const family = id.includes("opus") ? "Opus" : id.includes("sonnet") ? "Sonnet" : null;
	if (!family) return null;
	const own = family === "Opus" ? usage.weeklyOpus : usage.weeklySonnet;
	if (own) return { label: family, window: own };
	const row = usage.models.find((m) => m.name.toLowerCase().includes(family.toLowerCase()));
	return row ? { label: family, window: { pct: row.pct, resetsAt: row.resetsAt } } : null;
}

export type LimitRow = { readonly label: string; readonly window: UsageWindow; readonly size: "main" | "share" };

/**
 * Claude's plan limits for the left rail: the 5-hour and weekly windows as full
 * bars, then this chat's model share of the week as a thin one. The rail
 * scrolls, so all of them fit however short the window is. Each bar appears
 * only when the plan reports its window.
 */
export function limitRows(usage: ClaudeUsage, agent: AgentKind = "claude", model = ""): readonly LimitRow[] {
	const rows: LimitRow[] = [];
	if (usage.fiveHour) rows.push({ label: "5-hour", window: usage.fiveHour, size: "main" });
	if (usage.weekly) rows.push({ label: "Weekly", window: usage.weekly, size: "main" });
	const share = weeklyShare(usage, agent, model);
	if (share) rows.push({ label: `${share.label} wk`, window: share.window, size: "share" });
	return rows;
}

export type UsageAgent = "claude" | "agy" | "codex";
export type UsageBar = { readonly label: string; readonly window: UsageWindow | null };
export type UsageColumn = {
	readonly agent: UsageAgent;
	readonly name: string;
	/** The 5-hour window, then the week. */
	readonly bars: readonly [UsageBar, UsageBar];
	/** Tooltip lines beyond the two bars, e.g. "Opus wk 31% used". */
	readonly extra: readonly string[];
	/** The current chat runs on this AI. */
	readonly active: boolean;
};

const usedLine = (label: string, window: UsageWindow | null): string | null => (window ? `${label} ${formatPct(window.pct)} used` : null);
const lines = (...entries: (string | null)[]): string[] => entries.filter((e): e is string => e !== null);

/**
 * One column per AI for the usage panel: Claude, Gemini (Antigravity), Codex.
 * Each shows its 5-hour window and its week. Inside Antigravity a Claude or
 * GPT model draws on the third-party buckets and an Argon model on the Argon
 * week, so those take the bars; the rest go in the tooltip. Codex reports no
 * usage, so its bars stay empty.
 */
export function usageColumns(
	usage: ClaudeUsage | null,
	agyUsage: AgyUsage | null,
	agent: AgentKind,
	model: string,
	codexUsage: CodexUsage | null = null,
): readonly UsageColumn[] {
	// The share follows a Claude chat's model; from any other chat, Claude Code's default (Opus).
	const share = usage ? weeklyShare(usage, "claude", agent === "claude" ? model : "") : null;
	const claude: UsageColumn = {
		agent: "claude",
		name: "Claude",
		bars: [
			{ label: "5-hour", window: usage?.fiveHour ?? null },
			{ label: "Week", window: usage?.weekly ?? null },
		],
		extra: lines(share ? usedLine(`${share.label} wk`, share.window) : null),
		active: agent === "claude",
	};

	const id = agent === "agy" ? model.toLowerCase() : "";
	const thirdParty = /claude|opus|sonnet|gpt/.test(id);
	const argon = id.includes("argon");
	const a = agyUsage;
	const bars: readonly [UsageBar, UsageBar] = thirdParty
		? [
				{ label: "3P 5-hour", window: a?.thirdPartyFiveHour ?? null },
				{ label: "3P week", window: a?.thirdPartyWeekly ?? null },
			]
		: [
				{ label: "5-hour", window: a?.geminiFiveHour ?? null },
				argon ? { label: "Argon week", window: a?.argonWeekly ?? null } : { label: "Week", window: a?.geminiWeekly ?? null },
			];
	const extra = !a
		? []
		: thirdParty
			? lines(usedLine("Gemini 5h", a.geminiFiveHour), usedLine("Gemini wk", a.geminiWeekly), usedLine("Argon wk", a.argonWeekly))
			: lines(argon ? usedLine("Gemini wk", a.geminiWeekly) : usedLine("Argon wk", a.argonWeekly), usedLine("3P 5h", a.thirdPartyFiveHour), usedLine("3P wk", a.thirdPartyWeekly));
	const gemini: UsageColumn = { agent: "agy", name: "Gemini", bars, extra, active: agent === "agy" };

	const codex: UsageColumn = {
		agent: "codex",
		name: "Codex",
		bars: [
			{ label: "5-hour", window: codexUsage?.fiveHour ?? null },
			{ label: "Week", window: codexUsage?.weekly ?? null },
		],
		extra: ["Codex does not report its usage"],
		// A local or API model runs through Codex but uses none of the plan.
		active: agent === "codex" && !model.startsWith("api:"),
	};
	return [claude, gemini, codex];
}

/** A bar's fill height in percent, kept inside the track. */
export function barHeight(pct: number): number {
	return Math.min(100, Math.max(0, pct));
}

/** "Claude 5-hour: 18% used · resets in 2h 14m"; "Codex 5-hour: not reported". */
export function barTitle(name: string, bar: UsageBar, now: number): string {
	if (!bar.window) return `${name} ${bar.label}: not reported`;
	const resets = formatResetsIn(bar.window.resetsAt, now);
	return `${name} ${bar.label}: ${formatPct(bar.window.pct)} used${resets ? ` · ${resets}` : ""}`;
}

/** Compact appears from this share of the context window. */
export const COMPACT_FROM_PCT = 80;

/** 950, 1.5k, 142k. */
export function formatTokens(count: number): string {
	return count >= 1000 ? `${(count / 1000).toFixed(count >= 100000 ? 0 : 1)}k` : String(count);
}

export type ContextSummary =
	| { readonly kind: "unreported" }
	| {
			readonly kind: "claude";
			readonly used: string;
			readonly window: string;
			readonly pct: number;
			readonly cost: string;
			readonly turns: string;
			readonly canCompact: boolean;
	  };

/** What the right rail shows; null (hidden) until a Claude chat has reported its context. */
export function contextSummary(
	agent: AgentKind,
	context: { readonly used: number; readonly window: number } | null,
	totalCostUsd: number,
	turns: number,
): ContextSummary | null {
	if (agent === "codex") return { kind: "unreported" };
	if (!context || !(context.window > 0)) {
		return agent === "agy" ? { kind: "unreported" } : null;
	}
	const pct = Math.min(100, Math.round((context.used / context.window) * 100));
	return {
		kind: "claude",
		used: formatTokens(context.used),
		window: formatTokens(context.window),
		pct,
		cost: agent === "agy" ? "Quota" : `$${totalCostUsd.toFixed(2)}`,
		turns: `${turns} ${turns === 1 ? "turn" : "turns"}`,
		canCompact: pct >= COMPACT_FROM_PCT,
	};
}
