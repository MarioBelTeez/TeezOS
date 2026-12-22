import { create } from "zustand";
import type { AgyUsage, ClaudeUsage, CodexUsage } from "../../shared/usage.ts";
import { createUsagePoller, type UsagePoller } from "./usage-poller.ts";

/**
 * Claude's, Antigravity's and Codex's plan limits for the rails beside the composer.
 */

type UsageState = {
	readonly usage: ClaudeUsage | null;
	readonly agyUsage: AgyUsage | null;
	readonly codexUsage: CodexUsage | null;
};

export const useUsage = create<UsageState>(() => ({ usage: null, agyUsage: null, codexUsage: null }));

let pollers: UsagePoller[] = [];

/** The poller is written for Claude's shape; the others pass through it as they are. */
function poll<T>(fetch: () => Promise<T | null>, publish: (value: T | null) => void): UsagePoller {
	return createUsagePoller({
		fetch: fetch as unknown as () => Promise<ClaudeUsage | null>,
		publish: publish as unknown as (value: ClaudeUsage | null) => void,
		isVisible: () => document.visibilityState === "visible",
	});
}

/** Starts asking; returns the stop. Called once, from the shell. */
export function startUsagePolling(): () => void {
	const running = [
		poll(() => window.teez.agents.usage(), (usage) => useUsage.setState({ usage })),
		poll(() => window.teez.agents.agyUsage?.() ?? Promise.resolve(null), (agyUsage) => useUsage.setState({ agyUsage })),
		poll(() => window.teez.agents.codexUsage?.() ?? Promise.resolve(null), (codexUsage) => useUsage.setState({ codexUsage })),
	];
	const onVisibility = (): void => running.forEach((p) => p.visibilityChanged());
	document.addEventListener("visibilitychange", onVisibility);
	pollers = running;
	running.forEach((p) => p.start());
	return () => {
		document.removeEventListener("visibilitychange", onVisibility);
		running.forEach((p) => p.stop());
		if (pollers === running) pollers = [];
	};
}

/** A turn ended (or a session started): ask again once things settle. */
export function usageMayHaveChanged(): void {
	pollers.forEach((p) => p.turnEnded());
}
