import type { AgyUsage, ClaudeUsage, CodexUsage, UsageWindow } from "./usage.ts";

/**
 * How much of each plan is left, for the Orchestrator.
 *
 * Two uses: a one-line note slipped into the Lead's next message when a plan
 * crosses a band (so it doesn't have to remember to run `teezos status`), and
 * the user's cap ("keep N% of each plan"), which stops new workers on a plan
 * past it.
 */

export type PlanAgent = "claude" | "agy" | "codex";

export type PlanWindow = {
	/** Stable key for "was this announced already". */
	readonly key: string;
	readonly agent: PlanAgent;
	readonly label: string;
	readonly window: UsageWindow;
};

export type PlanUsage = {
	readonly claudeUsage: ClaudeUsage | null;
	readonly agyUsage: AgyUsage | null;
	readonly codexUsage?: CodexUsage | null;
};

/** A window whose reset time has already passed is effectively 0% used. */
function effectiveWindow(w: UsageWindow, now: number): UsageWindow {
	return w.resetsAt !== null && w.resetsAt <= now ? { ...w, pct: 0 } : w;
}

/** Every window there is a figure for, labelled the way a person reads it. */
export function planWindows(u: PlanUsage, now = Date.now()): PlanWindow[] {
	const rows: [string, PlanAgent, string, UsageWindow | null | undefined][] = [
		["claude-5h", "claude", "Claude 5-hour", u.claudeUsage?.fiveHour],
		["claude-week", "claude", "Claude week", u.claudeUsage?.weekly],
		["agy-5h", "agy", "Gemini 5-hour", u.agyUsage?.geminiFiveHour],
		["agy-week", "agy", "Gemini week", u.agyUsage?.geminiWeekly],
		["codex-5h", "codex", "Codex 5-hour", u.codexUsage?.fiveHour],
		["codex-week", "codex", "Codex week", u.codexUsage?.weekly],
	];
	return rows.flatMap(([key, agent, label, window]) => (window ? [{ key, agent, label, window: effectiveWindow(window, now) }] : []));
}

/**
 * The plan windows that govern a specific agent + model:
 * - Claude: 5-hour + weekly, plus weeklyOpus for Opus models and weeklySonnet for Sonnet models.
 * - Antigravity: argonWeekly for Argon models, thirdParty windows for Claude/GPT/OSS models,
 *   and Gemini 5-hour/weekly otherwise.
 * - Codex: 5-hour + weekly.
 */
export function windowsForModel(u: PlanUsage, agent: PlanAgent, model = "", now = Date.now()): PlanWindow[] {
	const rows: [string, string, UsageWindow | null | undefined][] = [];
	// A local or API model runs on no plan.
	if (model.startsWith("api:")) return [];
	if (agent === "claude") {
		rows.push(["claude-5h", "Claude 5-hour", u.claudeUsage?.fiveHour]);
		rows.push(["claude-week", "Claude week", u.claudeUsage?.weekly]);
		if (/opus/i.test(model)) rows.push(["claude-week-opus", "Claude week Opus", u.claudeUsage?.weeklyOpus]);
		if (/sonnet/i.test(model)) rows.push(["claude-week-sonnet", "Claude week Sonnet", u.claudeUsage?.weeklySonnet]);
	} else if (agent === "agy") {
		if (/argon/i.test(model)) {
			rows.push(["agy-argon-week", "Argon week", u.agyUsage?.argonWeekly]);
		} else if (/claude|gpt|oss|sonnet|opus|haiku/i.test(model)) {
			rows.push(["agy-3p-5h", "Antigravity 3P 5-hour", u.agyUsage?.thirdPartyFiveHour]);
			rows.push(["agy-3p-week", "Antigravity 3P week", u.agyUsage?.thirdPartyWeekly]);
		} else {
			rows.push(["agy-5h", "Gemini 5-hour", u.agyUsage?.geminiFiveHour]);
			rows.push(["agy-week", "Gemini week", u.agyUsage?.geminiWeekly]);
		}
	} else {
		rows.push(["codex-5h", "Codex 5-hour", u.codexUsage?.fiveHour]);
		rows.push(["codex-week", "Codex week", u.codexUsage?.weekly]);
	}
	return rows.flatMap(([key, label, window]) => (window ? [{ key, agent, label, window: effectiveWindow(window, now) }] : []));
}

/** Whether spawning or messaging `agent`/`model` would exceed the user's plan cap. */
export function isModelOverCap(
	u: PlanUsage,
	agent: PlanAgent,
	model: string | undefined,
	keepPct: number | null | undefined,
	now = Date.now(),
): boolean {
	const cap = capUsedPct(keepPct);
	if (cap === null) return false;
	return windowsForModel(u, agent, model ?? "", now).some((w) => w.window.pct >= cap);
}

/** The bands a note is sent at, plus the user's cap when one is set. */
function bandOf(pct: number, capUsedPct: number | null): number {
	const bands = [80, 90, 100, ...(capUsedPct !== null ? [capUsedPct] : [])].sort((a, b) => a - b);
	let band = 0;
	for (const b of bands) if (pct >= b) band = b;
	return band;
}

/** "keep 20%" → 80% used is the cap; 0 or nothing is no cap. */
export function capUsedPct(keepPct: number | null | undefined): number | null {
	if (typeof keepPct !== "number" || !Number.isFinite(keepPct) || keepPct <= 0) return null;
	return Math.max(1, Math.min(100, 100 - keepPct));
}

function resetText(at: number | null): string {
	if (!at) return "";
	return `, resets ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * The note for the Lead's next message, or null when nothing crossed a band
 * since the last one. `announced` remembers each window's band; it is updated
 * here, and a window that reset (lower band) can be announced again later.
 */
export function usageNotice(windows: readonly PlanWindow[], announced: Map<string, number>, keepPct: number | null = null): string | null {
	const cap = capUsedPct(keepPct);
	const crossed: PlanWindow[] = [];
	for (const w of windows) {
		const band = bandOf(w.window.pct, cap);
		const before = announced.get(w.key) ?? 0;
		if (band > before) crossed.push(w);
		announced.set(w.key, band);
	}
	if (crossed.length === 0) return null;
	const parts = crossed.map((w) => `${w.label} ${Math.round(w.window.pct)}% used${resetText(w.window.resetsAt)}`);
	const capped = cap !== null ? overCap(windows, keepPct) : [];
	const rule = capped.length > 0 ? ` The user keeps ${keepPct}% of each plan: new ${capped.join(" and ")} workers are refused until it resets.` : "";
	return `[TeezOS usage note, not from the user: ${parts.join("; ")}.${rule} Prefer an AI with plan left for new workers; \`teezos status\` has the rest.]`;
}

/** The AIs past the user's cap on any of their windows. */
export function overCap(windows: readonly PlanWindow[], keepPct: number | null | undefined): PlanAgent[] {
	const cap = capUsedPct(keepPct);
	if (cap === null) return [];
	const out = new Set<PlanAgent>();
	for (const w of windows) if (w.window.pct >= cap) out.add(w.agent);
	return [...out];
}
