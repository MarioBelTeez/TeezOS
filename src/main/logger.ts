import { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

/**
 * Small size-rotated log file under `userData/logs/main.log`.
 *
 * Every line is scrubbed for common credential shapes before touching disk so
 * stack traces, HTTP errors, and environment strings never leak tokens into a
 * log file someone later attaches to a bug report.
 */

export const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
	// GitHub personal access / OAuth / fine-grained tokens
	[/\b(?:gh[pousr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{20,255})\b/g, "[REDACTED]"],
	// OpenAI / Anthropic / Groq / Google / Slack style API keys
	[/\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[REDACTED]"],
	// Authorization headers / Bearer / Basic tokens
	[/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]"],
	// Credentials embedded in URLs: https://user:pass@host
	[/(https?:\/\/[^/\s:@]+):([^/\s@]+)@/gi, "$1:[REDACTED]@"],
];

/** Remove credential-shaped substrings from a log line. */
export function scrubSecrets(text: string): string {
	let out = text;
	for (const [pattern, replacement] of SECRET_PATTERNS) {
		out = out.replace(pattern, replacement);
	}
	return out;
}

export type Logger = {
	readonly logDir: string;
	readonly logFile: string;
	readonly info: (message: string) => void;
	readonly warn: (message: string) => void;
	readonly error: (message: string, err?: unknown) => void;
};

function formatError(err: unknown): string {
	if (err instanceof Error) return err.stack || `${err.name}: ${err.message}`;
	if (typeof err === "string") return err;
	try {
		return JSON.stringify(err);
	} catch {
		return String(err);
	}
}

export function createLogger(logDir: string, options: { readonly maxBytes?: number; readonly now?: () => Date } = {}): Logger {
	const logFile = path.join(logDir, "main.log");
	const backupFile = path.join(logDir, "main.log.1");
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_LOG_BYTES;
	const now = options.now ?? (() => new Date());

	const rotateIfNeeded = (): void => {
		try {
			const size = statSync(logFile).size;
			if (size < maxBytes) return;
			try {
				unlinkSync(backupFile);
			} catch {
				// No previous backup.
			}
			renameSync(logFile, backupFile);
		} catch {
			// File does not exist yet or cannot be rotated; keep going.
		}
	};

	const write = (level: "INFO" | "WARN" | "ERROR", message: string): void => {
		try {
			mkdirSync(logDir, { recursive: true });
			rotateIfNeeded();
			const stamp = now().toISOString();
			const clean = scrubSecrets(message).replace(/\r?\n/g, "\n  ");
			appendFileSync(logFile, `[${stamp}] [${level}] ${clean}\n`, "utf8");
		} catch {
			// Logging must never crash the main process.
		}
	};

	return {
		logDir,
		logFile,
		info: (message) => write("INFO", message),
		warn: (message) => write("WARN", message),
		error: (message, err) => write("ERROR", err !== undefined ? `${message}\n${formatError(err)}` : message),
	};
}
