import type { ClaudeModelRow } from "../../shared/models.ts";

/**
 * Claude Code's own model list, so the picker shows what the installed
 * Claude Code actually offers ("Opus 5.6" the day it ships) instead of a
 * list compiled into TeezOS. Asked the way the usage probe asks: a query whose
 * prompt never yields, so no message is sent and no tokens are spent; it loads
 * no settings, hooks or MCP servers.
 */

type ModelsHandle = { supportedModels?: () => Promise<unknown>; close?: () => void };
export type ModelsQueryFn = (args: { prompt: AsyncIterable<never>; options: Record<string, unknown> }) => ModelsHandle;

export const MODELS_TIMEOUT_MS = 30_000;

function readRows(raw: unknown): ClaudeModelRow[] | null {
	if (!Array.isArray(raw)) return null;
	const rows: ClaudeModelRow[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) continue;
		const { value, displayName, resolvedModel } = item as Record<string, unknown>;
		if (typeof value !== "string" || typeof displayName !== "string") continue;
		rows.push({ value, displayName, ...(typeof resolvedModel === "string" ? { resolvedModel } : {}) });
	}
	return rows.length > 0 ? rows : null;
}

export async function listClaudeModels(query: ModelsQueryFn, claudePath: string, cwd: string, timeoutMs = MODELS_TIMEOUT_MS): Promise<ClaudeModelRow[] | null> {
	let release: () => void = () => undefined;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	async function* never(): AsyncGenerator<never> {
		await held;
	}
	let handle: ModelsHandle | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		handle = query({
			prompt: never(),
			options: { cwd, pathToClaudeCodeExecutable: claudePath, settingSources: [], tools: [], strictMcpConfig: true, mcpServers: {}, permissionMode: "plan" },
		});
		const ask = handle.supportedModels;
		if (!ask) return null;
		const timedOut = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), timeoutMs);
		});
		return readRows(await Promise.race([ask.call(handle), timedOut]));
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
		release();
		try {
			handle?.close?.();
		} catch {
			// already gone
		}
	}
}
