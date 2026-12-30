/**
 * What's new in each version, in plain words, newest first. The What's new
 * window shows these once after an update, and on demand (Settings → Updates,
 * the command palette). A test fails when package.json's version has no
 * entry here, so a release can't ship without saying what changed.
 */

export type ChangelogSection = { readonly title: string; readonly items: readonly string[] };
export type ChangelogEntry = { readonly version: string; readonly date: string; readonly sections: readonly ChangelogSection[] };

export const CHANGELOG: readonly ChangelogEntry[] = [
	{
		version: "1.6.0",
		date: "2026-12-30",
		sections: [
			{
				title: "Startup animations, by smoky0y",
				items: [
					"Six full-screen GPU startup animations (Genesis, Overdrive, Singularity, Reactor, Resonance, and Mochi) with custom synthesized audio and instant Preview: Settings → General → Startup. Off by default, skippable with any key or click, and isolated in their own window so your workspace loads at full speed behind them.",
				],
			},
			{
				title: "Worktrees & shadow checkpoints",
				items: [
					"Isolated Git worktrees: run parallel chat tabs or `teezos spawn --worktree` workers in their own clean branch checkout without stepping on your main folder, then inspect diffs, merge, or remove them from Git → Worktrees (or `/worktree`).",
					"Automatic shadow checkpoints: TeezOS snapshots your workspace before every chat turn into an isolated shadow store without touching your project's `.git` (works in non-git folders too). Roll back any turn from Git → Checkpoints, `/rollback`, or `/checkpoint`.",
				],
			},
			{
				title: "Session search, skills & System Doctor",
				items: [
					"Full-transcript session search: search every past Claude Code, Codex, and Antigravity conversation by content with highlighted matches in the Sessions panel, or let orchestrators recall past solutions via `teezos recall`.",
					"Unified Skills manager: view and sync skills across Claude (`.claude/skills`) and Codex/Antigravity (`.agents/skills`) in Settings → Skills, draft reusable skills from chat with `/learn`, and inspect setup health from Settings → About → System Doctor (or `/doctor` and `teezos doctor --fix`).",
				],
			},
			{
				title: "Fixes",
				items: [
					"App updates on Windows now install silently without reopening the folder-picker wizard.",
					"Chats and spawned workers show up on the Agents Live map and Tree immediately while thinking, and idle Live map cards link straight to recent runs in Tree.",
					"Retrying a failed or stopped Antigravity message keeps any pasted screenshots attached.",
				],
			},
		],
	},
	{
		version: "1.5.2",
		date: "2026-12-30",
		sections: [
			{
				title: "Sound & surface textures",
				items: [
					"Settings → General → Sound: pick a tactile sound personality (Mechanical, Cinematic, Studio, Sci-Fi, Arcade, Minimal, or Off), a multi-layered startup foley signature (BelTeez Slash, Hardware Relay, Pixel Deck, or Off), and master volume, with instant Preview buttons.",
					"Added shared sound (`src/renderer/audio/sfx.ts` on UI SFX) and theme-aware halftone, Bayer pixel-dither, and simplex-grain texture libraries (`src/renderer/textures/`) for animations and panels.",
				],
			},
		],
	},
	{
		version: "1.5.1",
		date: "2026-12-30",
		sections: [
			{
				title: "First-time AI setup",
				items: [
					"One-Click Install on Windows now picks up a freshly installed Node.js immediately (or installs Node.js LTS via winget automatically) instead of reopening nodejs.org, and your open chat starts working right away without restarting TeezOS.",
					"Error cards when an AI isn't installed yet now have a direct Set up AI button and Retry, plus quick Setup commands in Ctrl+K.",
				],
			},
		],
	},
	{
		version: "1.5.0",
		date: "2026-12-29",
		sections: [
			{
				title: "Agents, by smoky0y",
				items: [
					"Codex agents started from a shell command (`codex exec`) now show up live in the Agents tab, on the Live map, in the chat's active count, and on your phone: steps as they happen, model, timer, and result.",
					"Every agent in the Agents tab and on the Live map now shows the thinking effort it runs at (chats, Claude subagents, Codex, and Antigravity).",
					"Claude subagents show the real model they run on (such as Haiku 5.5) instead of generic \"Subagent\", and default-model chats show their actual model.",
				],
			},
			{
				title: "Fixes, by smoky0y",
				items: [
					"Pressing Stop while a command is running now shows the turn as cancelled instead of failed, and keeps Stop active while Claude finishes any message queued behind it.",
					"The Live map no longer flickers between two layouts in a narrow panel (~590 px wide).",
				],
			},
		],
	},
	{
		version: "1.4.0",
		date: "2026-12-28",
		sections: [
			{
				title: "LLM Council",
				items: ["Type /council and a question: five advisors argue it from different sides, then you get one verdict. It runs in Teez Orchestrator, so it uses your plan limits faster than a normal message."],
			},
			{
				title: "Connections",
				items: [
					"Browse 25 services with search and categories, instead of a short list: Settings → Connections.",
					"Sign in to services like Notion, Linear or Vercel in your browser, with no key to copy.",
					"Search the official MCP registry for more. Nothing there is checked, so only add what you trust.",
					"Obscura, a browser your AIs can drive, is found by itself, and can be installed from its card on Windows.",
				],
			},
			{
				title: "Phone",
				items: ["Notifications are tried again after a lost connection.", "The phone app's background is pure black."],
			},
			{
				title: "Fixes",
				items: ["Antigravity's questions show as cards you can answer.", "Antigravity replies show how long they really took."],
			},
		],
	},
	{
		version: "1.3.0",
		date: "2026-12-26",
		sections: [
			{
				title: "Agents, by smoky0y",
				items: [
					"Live map: see your agents as small pixel characters at work around their orchestrator. Agents → Live map; the Tree is still there and stays the default.",
					"Pick a character for each model in Settings → Agents → Characters.",
					"An agent working in the background stays listed as running until it really ends, and the chat shows how many are working.",
					"Long replies show their time in minutes and hours.",
				],
			},
			{
				title: "More than one screen",
				items: ["Right-click a tab and pick Move to new window to put it on another monitor. Your windows come back the next time you start TeezOS."],
			},
			{
				title: "Canvas",
				items: ["Open 3D models in Canvas and turn them around, or ask your agent to build a 3D scene."],
			},
			{
				title: "Looks, by smoky0y",
				items: ["Twelve new themes, twenty in total: Settings → General → Appearance."],
			},
			{
				title: "Fixes",
				items: [
					"Antigravity carries on with the rest of the job when one action is refused, instead of stopping there.",
					"A project's main folder can no longer be deleted or renamed by mistake, and its .git folder stays off limits even through a link.",
				],
			},
		],
	},
	{
		version: "1.2.2",
		date: "2026-12-25",
		sections: [
			{
				title: "Updates",
				items: ["Settings → Updates has a new switch, Get pre-releases: turn it on to receive test versions automatically, before everyone else."],
			},
			{
				title: "Teez Orchestrator",
				items: [
					"It uses less of your Claude limit: Claude workers run on Sonnet at most unless it picks another model, instead of all on your chat's model.",
					"It is told to start workers on all your AIs (Claude, Codex, Antigravity) instead of Claude's own hidden subagents, and to pick a model for each job.",
				],
			},
		],
	},
	{
		version: "1.2.1",
		date: "2026-12-25",
		sections: [
			{
				title: "Setup guide",
				items: [
					"Everything Claude Code (ECC) installs again. Before, the button always failed with a line like \"de-DE - uk-UA - pl\". Its automatic hooks are left off.",
					"The video tools have 20 minutes to download instead of 3, and tools you already have no longer count as an error.",
					"When an install fails, you see the real reason.",
				],
			},
		],
	},
	{
		version: "1.2.0",
		date: "2026-12-24",
		sections: [
			{
				title: "Your own models",
				items: [
					"Settings → Local & API models: chat with models on your own PC (Ollama, LM Studio, llama.cpp, vLLM, Jan) or behind your own API key (OpenRouter, Gemini, Groq, OpenAI, DeepSeek, Mistral, xAI, Together, Fireworks, or any similar server). They sit in the same model menu and can edit files and run commands. Codex has to be installed; no ChatGPT login is needed.",
					"This part is new and has not been tried with every provider yet. If a model answers but its tools do not work, try Compatibility mode in its card.",
					"Teez Orchestrator can start workers on them. Only free local models are allowed until you also allow paid ones in Settings → Chat.",
				],
			},
			{
				title: "Chat",
				items: [
					"Closing and reopening TeezOS brings your chat tabs back as they were: same order, models and modes, with the same one in front.",
					"Past sessions now lists Codex chats too.",
					"The / menu no longer opens twice when the Helper is open.",
				],
			},
			{ title: "Voice", items: ["Removing a downloaded voice asks first."] },
		],
	},
	{
		version: "1.1.2",
		date: "2026-12-24",
		sections: [
			{
				title: "Voice",
				items: [
					"Kokoro is now the default voice: free, natural-sounding and running on your PC. If you never picked a voice, you now get Kokoro; a voice you chose yourself is kept.",
					"The first time you press a voice button, a short note explains it and the voice downloads with a progress bar (about 330 MB with a graphics card, 97 MB without). Until it is ready, Windows' voice speaks.",
					"Download or remove Kokoro voices one by one or a whole language at a time (English, Italian, French) in Settings → Chat → Voice. The model is shared; each voice is a small extra file.",
				],
			},
			{
				title: "Chat",
				items: [
					"Plan limits no longer take a line under the message box on wide screens: they sit inside the box's bottom bar when there is room, beside it on very wide windows, and in one compact line only on narrow ones.",
				],
			},
			{
				title: "Phone",
				items: [
					"Agents tab: each Orchestrator with its workers nested under it, plain chats on their own, and the model every agent runs on (Opus 5.6, GPT-5.5 Codex…).",
					"Below the agents, every plan limit the PC knows: 5-hour and weekly for Claude, Antigravity and Codex, with % used and reset time (no data is shown as such).",
					"Automations moved to the Server tab, folded away under Automations, with Run now and each run's log.",
				],
			},
		],
	},
	{
		version: "1.1.1",
		date: "2026-12-22",
		sections: [
			{
				title: "Phone",
				items: [
					"New Agents tab on the phone: every PC chat, subagent and Orchestrator worker plus your server runs at a glance, with a Needs you filter (replaces Runs).",
					"Hold Mic on the phone to dictate a message; it is turned into text with your Groq key (send it to the phone server from Settings → Feed).",
					"Approvals that came in just before you walked away from the PC are now pushed to your phone, marked urgent.",
					"A message from the phone that the PC does not confirm stays in the box with Retry, instead of vanishing.",
					"Notifications re-register on every launch, with a Send test notification button (⚙ on the PC tab); a push when the PC goes offline mid-turn.",
					"App-icon badge with the number of chats that need you; the app opens offline with a banner; PC tab drafts are kept.",
				],
			},
			{
				title: "New",
				items: [
					"Link the GitHub CLI in Settings → Chat (install, sign in, sign out). When it is signed in your AIs know they can use gh, and Source control gets a Create pull request button.",
					"Phone mirror settings take any phone server URL, SSH host and container, or show the token to set it up by hand.",
				],
			},
		],
	},
	{
		version: "1.1.0",
		date: "2026-12-22",
		sections: [
			{
				title: "Faster & lighter",
				items: [
					"Much faster startup: minified app and worker bundles and lazy-loaded Monaco, panels, Settings, onboarding, and math rendering (cutting startup JavaScript by 92%, from 11.5 MB to 882 KB).",
					"Lower idle CPU/GPU in Brain: the vault graph now pauses its animation loop once settled and wakes on interaction.",
				],
			},
			{
				title: "Brain",
				items: [
					"New installs default to a \"TeezOS Brain\" folder and let you pick a custom folder name during setup. Existing setups keep their current folder untouched.",
				],
			},
			{
				title: "Chat & Orchestrator",
				items: [
					"Closing a working Claude tab now stops the Claude Code process immediately, and chats automatically recover and resume if the CLI exits unexpectedly.",
					"Claude error cards now show the actual SDK error details; failed model or permission switches roll back with a toast; Bypass mode works reliably; reopening an already-open past session focuses its existing tab.",
					"Orchestrator workers stay attached when switching a Lead's AI or role, and closing a Lead with running workers now asks whether to stop or keep them.",
					"Added `teezos close ID` to close finished worker tabs and free slots; plan caps now refresh stale usage and check model-specific limits; workers never receive broader permissions than their Lead.",
					"Orchestrator `wait`, `list`, and `status` avoid repeating seen worker replies, block cleanly while waiting on approvals, and cancel abandoned waits on disconnect.",
				],
			},
			{
				title: "Security & reliability",
				items: [
					"Clicking local or relative file links in chat and Brain now only opens safe document types inside your pinned workspaces or vault, and reveals other files in Explorer instead of running them.",
					"Single-instance lock: launching TeezOS while already open now focuses the existing window.",
					"Added automatic renderer crash recovery with loop protection, a scrubbed rotating log file (`main.log`), and an \"Open logs folder\" button in Settings → About.",
					"Hardened Codex connections (split UTF-8 chunks, broken-pipe safety, failed startup cleanup, protocol decline shapes), absolute `git`/`node` resolution, window permission defaults, corrupt `connections.json` backup, and `GH_TOKEN` verification.",
				],
			},
		],
	},
	{
		version: "1.0.15",
		date: "2026-12-22",
		sections: [
			{
				title: "New",
				items: [
					"What's new: this window. It opens once after each update, and any time from Settings → Updates or the command palette (Ctrl+K).",
					"Kokoro speaks Italian and French: Sara and Nicola (Italian), Siwis (French). Auto picks the voice by the reply's language. These voices are fewer and rougher than the English ones. Settings → Chat → Voice.",
				],
			},
			{
				title: "Phone",
				items: ["The phone app's tab bar is back where it was: the 1.0.14 layout change is undone."],
			},
			{
				title: "Under the hood",
				items: [
					"Build tools updated (Vite 7.3.8, sharp, semver): clears the security advisories on the development tools. Nothing changes in the app.",
					"Third-party notices: the Kokoro voice's pronunciation library (eSpeak NG, GPL-3.0) is credited in Settings → About and in THIRD-PARTY-NOTICES.md.",
				],
			},
		],
	},
	{
		version: "1.0.14",
		date: "2026-12-22",
		sections: [
			{
				title: "Voice",
				items: [
					"Spoken replies: the speaker button reads answers aloud, prose only (code and tool details are skipped).",
					"Talk mode (headphones button): talk, it sends when you stop, speaks the reply and listens again. Talk over it to interrupt; answer approvals with allow / deny (also sì / no, oui / non). Long answers get a short spoken summary.",
					"Voices: Windows voices, ElevenLabs (your key), or Kokoro, a free voice that runs on your PC (experimental). Settings → Chat → Voice.",
				],
			},
			{
				title: "Orchestrator",
				items: ["Switch a chat to Teez Orchestrator and back without losing the conversation: /orchestrator, /plain, the role picker, or just send \"go orchestrator\"."],
			},
		],
	},
	{
		version: "1.0.13",
		date: "2026-12-22",
		sections: [
			{
				title: "Models",
				items: [
					"The Claude model list comes from your installed Claude Code, so new models (Opus 5.6, Sonnet 5.6) appear by themselves, under their real names. Run claude update to get them.",
				],
			},
			{ title: "Phone", items: ["Send pictures from the phone's PC tab into a PC chat (needs the phone server updated too)."] },
		],
	},
	{
		version: "1.0.12",
		date: "2026-12-22",
		sections: [
			{
				title: "New",
				items: [
					"Dictation (experimental): the mic button in the chat box, or Ctrl+Shift+Space. Needs a free Groq key in Settings → Feed.",
					"Codex plan limits in the usage bars, next to Claude's and Antigravity's.",
					"Switching a chat to another AI now says \"Picking up from …\" with the old chat's transcript, instead of pasting a summary.",
				],
			},
			{
				title: "Orchestrator",
				items: [
					"It is told when any plan passes 80%, 90% or 100%.",
					"Keep part of each plan: Settings → Chat → Teez Orchestrator refuses new workers on a plan past your cap.",
				],
			},
		],
	},
	{
		version: "1.0.11",
		date: "2026-12-22",
		sections: [
			{
				title: "Fixes",
				items: [
					"No more console windows flashing from Antigravity and Codex helpers on Windows.",
					"Settings → Updates shows the version installed on this PC.",
				],
			},
		],
	},
];

/** -1, 0 or 1, numerically per part: "1.0.10" is newer than "1.0.9". */
export function compareVersions(a: string, b: string): number {
	const pa = a.split(/[.+-]/).map((p) => Number.parseInt(p, 10) || 0);
	const pb = b.split(/[.+-]/).map((p) => Number.parseInt(p, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d !== 0) return d < 0 ? -1 : 1;
	}
	return 0;
}

/**
 * The entries to show on start, or none. `lastSeen` is the version whose
 * notes were last shown (null: never). A fresh install shows nothing (the
 * welcome tour covers it); someone who used TeezOS before this window
 * existed sees the current version's notes once.
 */
export function whatsNewFor(current: string, lastSeen: string | null, usedBefore: boolean, log: readonly ChangelogEntry[] = CHANGELOG): readonly ChangelogEntry[] {
	if (lastSeen === null) return usedBefore ? log.filter((e) => compareVersions(e.version, current) === 0) : [];
	if (compareVersions(current, lastSeen) <= 0) return [];
	return log.filter((e) => compareVersions(e.version, lastSeen) > 0 && compareVersions(e.version, current) <= 0);
}
