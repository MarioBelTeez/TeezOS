import { tmpdir } from "node:os";
import type { QueryFn } from "../../../src/main/claude/service.ts";
import { createEngineService } from "../../../src/main/feed/engines/service.ts";
import { jobFolders, liveReadSource } from "../../../src/main/feed/live.ts";
import { DEFAULT_FEED_PREFS } from "../../../src/shared/feed-engine.ts";
import type { PhoneConfig } from "./config.ts";
import type { GitSync } from "./git-sync.ts";
import { readServerKey } from "./keys.ts";
import { feedRoute } from "./routes/feed.ts";
import type { Route } from "./http.ts";

const NO_KEY = "No Gemini or Groq key is saved on the server (keys.json). The phone cannot use Claude for Feed.";

/** The Feed route as the server runs it: Gemini or Groq from keys.json, the desktop's real reader, no Claude engine. */
export function createFeedRoute(config: PhoneConfig, sync: GitSync): Route {
	const geminiKey = (): string | null => readServerKey(config.secretsDir, "gemini");
	const groqKey = (): string | null => readServerKey(config.secretsDir, "groq");
	const engines = createEngineService({
		fetch: (url, init) => fetch(url, init),
		// The Claude engine needs the desktop's Claude Code locator; the phone offers Gemini and Groq only.
		query: (() => {
			throw new Error(NO_KEY);
		}) as unknown as QueryFn,
		claudePath: () => null,
		geminiKey,
		groqKey,
		prefs: () => DEFAULT_FEED_PREFS,
		now: Date.now,
	});
	const folders = jobFolders(tmpdir());
	folders.sweep();
	return feedRoute({
		vault: config.vaultDir,
		dataDir: config.dataDir,
		sync,
		// TEEZ_PHONE_WATCH: the installed watch.py (no Claude plugin cache on the server).
		readSource: liveReadSource(config.watchScript ? { watchScript: config.watchScript } : {}),
		workDir: folders,
		groqKey,
		now: Date.now,
		complete: async (item, source, titles, workDir, signal) => {
			// With neither key the desktop falls back to Claude; here that means no key.
			if (engines.status().engine === "claude") return { ok: false, kind: "auth", error: NO_KEY, engine: "claude" };
			return engines.complete(item, source, titles, workDir, signal);
		},
	});
}
