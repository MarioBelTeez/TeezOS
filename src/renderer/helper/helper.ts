import { isModelId } from "../../shared/model-providers.ts";
import { create } from "zustand";
import type { AgentKind } from "../../main/agents/registry.ts";
import type { ModelChoice } from "../../shared/models.ts";

/**
 * The TeezAI Helper's own state: the drawer open or not, how wide, and which
 * model answers. The pick and the width are kept in localStorage (they are
 * the Helper's, not settings for every chat). The key keeps its old name so
 * a pick made when this was the Lead drawer carries over.
 */

export type HelperPick = { readonly agent: AgentKind; readonly model: string };

const KEY = "teezos.lead";
const WIDTH_KEY = "teezos.helper.width";

/** The drawer's width: narrow enough to leave the work beside it in view, wide enough for a chat. */
export const HELPER_WIDTH = { initial: 400, min: 320, max: 900 } as const;

/** A width to use: within the limits and never more than 70% of the window. */
export function clampWidth(width: number, windowWidth: number): number {
	const max = Math.max(HELPER_WIDTH.min, Math.min(HELPER_WIDTH.max, Math.floor(windowWidth * 0.7)));
	if (!Number.isFinite(width)) return Math.min(HELPER_WIDTH.initial, max);
	return Math.round(Math.min(max, Math.max(HELPER_WIDTH.min, width)));
}

/** Claude Opus first, then Codex, then Gemini: the strongest planner the user has signed in to. */
const PREFERENCE: readonly AgentKind[] = ["claude", "codex", "agy"];

/** Which model answers: the saved pick while its AI is ready, else the first ready AI's first model. */
export function pickHelper(ready: ReadonlySet<AgentKind>, saved: HelperPick | null, choices: readonly ModelChoice[]): HelperPick | null {
	if (saved && ready.has(saved.agent)) {
		const offered = choices.filter((c) => c.agent === saved.agent);
		// A saved model no longer offered falls back to that AI's first one (or its default, "").
		if (offered.length === 0 || offered.some((c) => c.id === saved.model)) return saved;
		return { agent: saved.agent, model: offered[0]?.id ?? "" };
	}
	for (const agent of PREFERENCE) {
		if (!ready.has(agent)) continue;
		const first = choices.find((c) => c.agent === agent);
		return { agent, model: first?.id ?? "" };
	}
	return null;
}

export function parsePick(raw: string | null): HelperPick | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Record<string, unknown>;
		const agent = value["agent"];
		const model = value["model"];
		if ((agent === "claude" || agent === "codex" || agent === "agy") && typeof model === "string" && isModelId(model)) return { agent, model };
	} catch {
		// A broken value is no pick.
	}
	return null;
}

function readPick(): HelperPick | null {
	try {
		return parsePick(localStorage.getItem(KEY));
	} catch {
		return null;
	}
}

function readWidth(): number {
	try {
		return Number(localStorage.getItem(WIDTH_KEY) ?? HELPER_WIDTH.initial);
	} catch {
		return HELPER_WIDTH.initial;
	}
}

type HelperState = {
	readonly open: boolean;
	readonly saved: HelperPick | null;
	/** As dragged; clamp it to the window with clampWidth before use. */
	readonly width: number;
	readonly toggle: () => void;
	readonly close: () => void;
	readonly choose: (pick: HelperPick) => void;
	readonly setWidth: (width: number) => void;
};

export const useHelper = create<HelperState>((set, get) => ({
	open: false,
	saved: readPick(),
	width: readWidth(),
	toggle: () => set({ open: !get().open }),
	close: () => set({ open: false }),
	setWidth: (width) => {
		try {
			localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
		} catch {
			// Not saved: it still applies until the app closes.
		}
		set({ width });
	},
	choose: (pick) => {
		try {
			localStorage.setItem(KEY, JSON.stringify(pick));
		} catch {
			// Not saved: it still applies until the app closes.
		}
		set({ saved: pick });
	},
}));

/** What the greeting offers to ask, before anything is typed. */
export const STARTERS: readonly string[] = [
	"What can TeezOS do, and where do I start?",
	"Read my Brain and tell me what I should focus on today.",
	"How do I get Claude, Codex and Gemini working on one job together?",
];
