import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileChangeInput } from "../codex/events.ts";
import type { HistoryItem, SessionSummary } from "./history.ts";
import { codexRollouts } from "./transcript-file.ts";

/**
 * A Codex session file (`~/.codex/sessions/…/rollout-…-<id>.jsonl`) as the
 * items a chat folds. Codex writes one `item_completed` record per finished
 * step; the rest of the file (raw requests, instructions, token counts) is
 * not conversation. Anything unknown is skipped.
 */

const MAX_ITEMS = 400;
/** What a session was about is in the head of its file. */
const HEAD_LINES = 80;

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const words = (content: unknown): string =>
	(Array.isArray(content) ? content : [])
		.map((part) => (isBag(part) ? str(part["text"]) : ""))
		.filter(Boolean)
		.join("\n");

function toolItems(item: Bag, name: string, input: Record<string, unknown>, output: string): HistoryItem[] {
	const toolUseId = str(item["id"]);
	if (!toolUseId) return [];
	const status = str(item["status"]);
	const isError = status !== "completed";
	const content = status === "declined" ? "Declined: it did not run." : output || (isError ? `Ended: ${status || "unknown"}` : "");
	return [
		{ kind: "tool-start", sessionId: "", toolUseId, name, input, parentToolUseId: null },
		{ kind: "tool-end", sessionId: "", toolUseId, isError, content, parentToolUseId: null },
	];
}

function toItems(item: Bag): HistoryItem[] {
	switch (item["type"]) {
		case "UserMessage": {
			const text = words(item["content"]);
			const images = (Array.isArray(item["content"]) ? item["content"] : []).filter((p) => isBag(p) && /image/i.test(str(p["type"]))).length;
			const marker = images > 0 ? `[${images} image${images === 1 ? "" : "s"}]` : "";
			const shown = [text, marker].filter(Boolean).join("\n");
			return shown ? [{ kind: "user", text: shown }] : [];
		}
		case "AgentMessage": {
			const text = words(item["content"]);
			return text ? [{ kind: "text", sessionId: "", text }] : [];
		}
		case "CommandExecution": {
			// ["pwsh.exe", "-Command", "the command"]: the last part is what the model wrote.
			const command = Array.isArray(item["command"]) ? str(item["command"].at(-1)) : str(item["command"]);
			return toolItems(item, "Bash", { command }, str(item["aggregated_output"]));
		}
		case "FileChange": {
			const changes = isBag(item["changes"]) ? Object.entries(item["changes"]).map(([path, c]) => ({ path, diff: isBag(c) ? str(c["unified_diff"]) || str(c["content"]) : "" })) : item["changes"];
			const input = fileChangeInput(changes);
			return input ? toolItems(item, "Edit", input, "") : [];
		}
		default:
			return [];
	}
}

/** The conversation in a Codex session file, newest MAX_ITEMS kept; [] when it cannot be read. */
export async function readCodexTranscript(file: string): Promise<HistoryItem[]> {
	let raw: string;
	try {
		raw = await readFile(file, "utf8");
	} catch {
		return [];
	}
	const items: HistoryItem[] = [];
	for (const line of raw.split("\n")) {
		// Most of the file is something else: skip it without parsing.
		if (!line.includes('"item_completed"')) continue;
		try {
			const entry: unknown = JSON.parse(line);
			const payload = isBag(entry) && isBag(entry["payload"]) ? entry["payload"] : null;
			if (payload?.["type"] === "item_completed" && isBag(payload["item"])) items.push(...toItems(payload["item"]));
		} catch {
			// a line cut off by a crash
		}
	}
	return items.slice(-MAX_ITEMS);
}

type Head = { readonly id: string; readonly title: string; readonly provider: string; readonly model: string };

/** Who and what a session file is; null when it ran in another folder or nothing was ever asked. */
async function headOf(file: string, folder: string): Promise<Head | null> {
	const input = createReadStream(file, { encoding: "utf8" });
	const lines = createInterface({ input, crlfDelay: Infinity });
	let id = "";
	let provider = "";
	let model = "";
	let title = "";
	let count = 0;
	try {
		for await (const line of lines) {
			if (++count > HEAD_LINES) break;
			let entry: unknown;
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			if (!isBag(entry) || !isBag(entry["payload"])) continue;
			const payload = entry["payload"];
			if (entry["type"] === "session_meta" && !id) {
				if (sameFolder(str(payload["cwd"])) !== folder) return null;
				id = str(payload["id"]);
				provider = str(payload["model_provider"]);
			} else if (entry["type"] === "turn_context") model ||= str(payload["model"]);
			else if (payload["type"] === "item_completed" && isBag(payload["item"]) && payload["item"]["type"] === "UserMessage") title ||= words(payload["item"]["content"]) || "Image";
			if (id && model && title) break;
		}
	} catch {
		return null;
	} finally {
		lines.close();
		input.destroy();
	}
	return id && title ? { id, title, provider, model } : null;
}

const sameFolder = (path: string): string => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));

/**
 * The Codex sessions run in a folder, newest first. `modelOf` names the model
 * as TeezOS does, from Codex's provider and model.
 */
export async function listCodexSessions(root: string, cwd: string, modelOf: (provider: string, model: string) => string, limit = 150): Promise<SessionSummary[]> {
	const folder = sameFolder(cwd);
	const out: SessionSummary[] = [];
	for await (const file of codexRollouts(root)) {
		if (out.length >= limit) break;
		const head = await headOf(file, folder);
		if (!head || out.some((s) => s.id === head.id)) continue;
		const info = await stat(file).catch(() => null);
		if (!info) continue;
		const title = head.title.replace(/\s+/g, " ").trim();
		out.push({ id: head.id, agent: "codex", title: title.length > 90 ? `${title.slice(0, 90)}…` : title, modified: Math.round(info.mtimeMs), size: info.size, model: modelOf(head.provider, head.model) });
	}
	return out;
}
