import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The API keys the PC pushes to the server (Settings → Feed → Send keys to the
 * phone server), in `<secretsDir>/keys.json`. Read when asked, so a new key
 * works without a restart. Never logged.
 */

const KEYS_FILE = "keys.json";

export type ServerKey = "gemini" | "groq";

export function readServerKey(secretsDir: string, name: ServerKey): string | null {
	const file = path.join(secretsDir, KEYS_FILE);
	if (!existsSync(file)) return null;
	try {
		const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
		const value = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>)[name] : undefined;
		return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
	} catch {
		return null;
	}
}
