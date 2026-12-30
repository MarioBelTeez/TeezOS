import { homedir } from "node:os";
import { statSync } from "node:fs";
import { delimiter } from "node:path";
import { Notification, app, ipcMain, shell, type BrowserWindow } from "electron";
import { appIsFocused } from "../popouts.ts";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { resolveClaudeBinary, type LocateResult } from "../claude/locator.ts";
import { ClaudeSession, type QueryFn } from "../claude/service.ts";
import { ChatRegistry, type AgentKind, type SessionFactory } from "../agents/registry.ts";
import { CLAUDE_PERMISSION_MODES, CODEX_PERMISSION_MODES, type SettingsStore } from "../settings/store.ts";
import { teezosContext, type ContextAgent } from "../../shared/agent-context.ts";
import { ghStatus } from "../github/gh.ts";
import { deleteSession, listSessions, readTranscript, type SessionAgent } from "../sessions/history.ts";
import { SessionRoles, withRoles } from "../sessions/roles.ts";
import { deleteAgySession, listAgySessions, readAgyTranscript } from "../sessions/agy-history.ts";
import { AgySession } from "../agy/session.ts";
import { fetchAgyUsage, listModels, resolveAgy } from "../agy/locate.ts";
import { CodexSession } from "../codex/session.ts";
import { ExecTracker } from "../codex/exec-tracker.ts";
import { isSupportedCodex, parseCodexVersion, resolveCodex } from "../codex/locate.ts";
import { codexStatus, probeCodex, readCodexUsage, readCodexVersion } from "../codex/status.ts";
import { execFileSync } from "node:child_process";
import type { ClaudeUsage, CodexUsage } from "../../shared/usage.ts";
import { capUsedPct, isModelOverCap, planWindows, usageNotice, type PlanAgent, type PlanUsage } from "../../shared/plan-headroom.ts";
import { listCodexSessions, readCodexTranscript } from "../sessions/codex-history.ts";
import { findTranscriptFile } from "../sessions/transcript-file.ts";
import { validateImages } from "../../shared/images.ts";
import { isEffort } from "../../shared/effort.ts";
import { agentDefaults } from "../../shared/agent-defaults.ts";
import { apiModelId, isLocalProvider, isModelId, sameProvider } from "../../shared/model-providers.ts";
import type { ProviderManager } from "../providers/manager.ts";
import { attentionForApproval, attentionForEvent, type Attention, type AttentionContext } from "../agents/attention.ts";
import { UsageProbe } from "../claude/usage-probe.ts";
import { AutoContinue } from "../agents/auto-continue.ts";
import { join } from "node:path";
import type { PresenceTracker } from "../discord/presence.ts";
import type { MirrorBridge } from "../mirror/bridge.ts";
import { planRemoteSend } from "../mirror/remote-send.ts";
import { mirrorUsageFrom, type MirrorEvent } from "../../shared/mirror.ts";
import { Orchestrator, type WorkerCreate } from "../orchestrator/service.ts";
import { startOrchestratorServer } from "../orchestrator/server.ts";
import { formatPeek } from "../../shared/peek.ts";
import { installCli, leadEnv, type CliPaths } from "../orchestrator/cli.ts";
import { CLAUDE_CHOICES, claudeChoicesFrom, type ModelChoice } from "../../shared/models.ts";
import { listClaudeModels, type ModelsQueryFn } from "../claude/models.ts";
import { AGY_CALL, capWorkerPermission, helperContext, leadContext, workerModel, type Manifest } from "../../shared/orchestrator.ts";
import { connectionsContext } from "../../shared/connections.ts";
import type { ConnectionManager } from "../connections/manager.ts";
import { checkClaude } from "../agents/setup.ts";

/** Lets the Discord status follow the chats; `changed` is called when it should be redrawn. */
export type ChatPresence = { readonly tracker: PresenceTracker; readonly changed: () => void };

/**
 * Chats over IPC. The window opens a chat for a workspace and gets an id
 * back; everything after that — messages, approvals, Stop, model switches —
 * is addressed by that id, and every event comes back wrapped with it.
 */

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

let cachedClaude: LocateResult | null = null;
let cachedAgy: string | null | undefined;

/** Antigravity's CLI, or null when it is not installed. Only a hit is cached, so installing mid-run works without restarting. */
export function locateAgy(): string | null {
	if (!cachedAgy) {
		cachedAgy = resolveAgy({
			platform: process.platform,
			env: process.env,
			home: homedir(),
			pathEntries: (process.env["PATH"] ?? "").split(delimiter).filter(Boolean),
			isFile,
		});
	}
	return cachedAgy;
}

let cachedCodex: string | null | undefined;
let cachedCodexVersion: string | null | undefined;

/** Codex's native executable, or null when it is not installed. Only a hit is cached. */
export function locateCodex(): string | null {
	if (!cachedCodex) {
		cachedCodex = resolveCodex({
			platform: process.platform,
			env: process.env,
			home: homedir(),
			pathEntries: (process.env["PATH"] ?? "").split(delimiter).filter(Boolean),
			isFile,
		});
	}
	return cachedCodex;
}

/** Codex's version; re-read if an unsupported or missing copy is upgraded mid-session. */
function codexVersionOnce(codexPath: string): string | null {
	if (!cachedCodexVersion || !isSupportedCodex(cachedCodexVersion)) {
		try {
			cachedCodexVersion = parseCodexVersion(execFileSync(codexPath, ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true }));
		} catch {
			cachedCodexVersion = null;
		}
	}
	return cachedCodexVersion;
}

/** Resolve Claude Code; only a found binary is cached so one-click install works without restarting TeezOS. */
export function locateClaude(): LocateResult {
	if (!cachedClaude?.ok) {
		cachedClaude = resolveClaudeBinary({
			platform: process.platform,
			home: homedir(),
			pathEntries: (process.env["PATH"] ?? "").split(delimiter).filter(Boolean),
			isFile,
		});
	}
	return cachedClaude;
}

const isText = (value: unknown): value is string => typeof value === "string";

/** "busy": the file stayed open (a Claude process still has it) through every retry. */
export type SessionDeleteResult = "deleted" | "missing" | "busy";
const DELETE_ATTEMPTS = 6;
const DELETE_RETRY_MS = 500;

export type ExtraFactories = Partial<Record<AgentKind, SessionFactory>>;

export function registerChatIpc(
	store: SettingsStore,
	getWindow: () => BrowserWindow | null,
	extra: ExtraFactories = {},
	presence?: ChatPresence,
	mirror?: MirrorBridge,
	connections?: ConnectionManager,
	providers?: ProviderManager,
): ChatRegistry {
	const track = (changed: boolean | undefined): void => {
		if (changed) presence?.changed();
	};
	const send = (channel: string, payload: unknown): void => {
		const window = getWindow();
		if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
	};

	/** Where the AI is running, read fresh per chat so a newly set Brain is picked up. */
	const contextFor = (agent: ContextAgent, role?: "lead" | "helper" | "worker", hasToken = false): string => {
		// gh's login from the short cache: never waits on gh, and refreshes behind it when stale.
		const plain = teezosContext({ agent, vaultPath: store.get().vaultPath ?? null, github: ghStatus.peek() });
		// Services the chat can call, by name only: their tools are listed when an AI asks.
		const names = hasToken && cli ? (connections?.enabled().map((c) => c.id) ?? []) : [];
		const how = agent === "agy" ? { powershell: AGY_CALL } : { cli: agent === "claude" || process.platform !== "win32" ? (cli?.sh ?? "") : (cli?.cmd ?? "") };
		const base = names.length > 0 ? [plain, connectionsContext(names, how)].join("\n\n") : plain;
		if (role === "helper") return [base, helperContext(cli ? how : null)].join("\n\n");
		if (role !== "lead" || !cli) return base;
		// Claude's Bash tool is Git Bash on Windows: the sh shim. Codex uses cmd/PowerShell: the .cmd.
		// Antigravity's sandboxed shell cannot read ~/.teezos at all, so it calls the server from PowerShell.
		if (agent === "agy") return [base, leadContext({ powershell: true })].join("\n\n");
		return [base, leadContext({ cli: agent === "claude" || process.platform !== "win32" ? cli.sh : cli.cmd })].join("\n\n");
	};

	const claudeFactory: SessionFactory = (options, callbacks) => {
		const located = locateClaude();
		if (!located.ok) return { error: located.reason, reason: "claude-not-found" };
		return new ClaudeSession({
			// The SDK's own message type is wider than the converter needs; the
			// converter validates every field it reads, so `unknown` is honest.
			query: query as unknown as QueryFn,
			claudePath: located.path,
			cwd: options.cwd,
			model: options.model,
			effort: options.effort,
			permissionMode: options.permission,
			...(options.resume ? { resume: options.resume } : {}),
			context: contextFor("claude", options.role, Boolean(options.env)),
			...(options.env ? { env: options.env } : {}),
			onEvent: callbacks.onEvent,
			onApproval: callbacks.onApproval,
		});
	};

	const agyFactory: SessionFactory = (options, callbacks) => {
		const agyPath = locateAgy();
		if (!agyPath) return { error: "Antigravity's CLI (agy) was not found.", reason: "agy-not-found" };
		return new AgySession({
			agyPath,
			cwd: options.cwd,
			model: options.model,
			permission: options.permission,
			effort: options.effort,
			...(options.resume ? { resume: options.resume } : {}),
			context: contextFor("agy", options.role, Boolean(options.env)),
			...(options.env ? { env: options.env } : {}),
			onEvent: callbacks.onEvent,
		});
	};

	const codexFactory: SessionFactory = (options, callbacks) => {
		const codexPath = locateCodex();
		if (!codexPath) return { error: "Codex was not found.", reason: "codex-not-found" };
		const version = codexVersionOnce(codexPath);
		if (!version || !isSupportedCodex(version)) return { error: `Codex ${version ?? "(unknown version)"} is not supported.`, reason: "codex-unsupported" };
		// A local or API model: this chat's Codex process talks to that provider instead of the ChatGPT plan.
		const launch = providers?.launch(options.model) ?? null;
		if (launch && "error" in launch) return { error: launch.error, reason: "provider-missing" };
		const env = { ...options.env, ...launch?.env };
		return new CodexSession({
			codexPath,
			cwd: options.cwd,
			model: options.model,
			permission: options.permission,
			effort: options.effort,
			...(options.resume ? { resume: options.resume } : {}),
			onEvent: callbacks.onEvent,
			onApproval: callbacks.onApproval,
			clientVersion: app.getVersion(),
			context: contextFor("codex", options.role, Boolean(options.env)),
			...(Object.keys(env).length > 0 ? { env } : {}),
			...(launch ? { providerArgs: launch.args } : {}),
		});
	};

	const factories: Partial<Record<AgentKind, SessionFactory>> = { claude: claudeFactory, agy: agyFactory, codex: codexFactory, ...extra };
	const sessionRoles = new SessionRoles(join(app.getPath("userData"), "session-roles.json"));

	// One for all chats: a log followed for one is never taken for another's.
	const execRuns = new ExecTracker({ sessionsRoot: join(process.env["CODEX_HOME"] || join(homedir(), ".codex"), "sessions") });

	const factory: SessionFactory = (options, callbacks) => {
		const chosen = factories[options.agent];
		if (!chosen) {
			return { error: `The ${options.agent} agent is not available.`, reason: "agent-missing" };
		}
		// A Helper, worker or Orchestrator chat notes its role once its session has an id (see sessions/roles.ts).
		const role = options.role;
		// Agents it starts with `codex exec` are told among its own events.
		const runs = execRuns.chat({ cwd: options.cwd, onEvent: callbacks.onEvent });
		const session = chosen(options, {
			...callbacks,
			onEvent: (event) => {
				if (role && event.kind === "session-ready" && event.sessionId) sessionRoles.record(event.sessionId, role);
				runs.push(event);
			},
		});
		if ("error" in session) {
			runs.dispose();
			return session;
		}
		const dispose = session.dispose.bind(session);
		session.dispose = () => {
			runs.dispose();
			dispose();
		};
		return session;
	};

	const shown = new Set<Notification>();
	/** Only while the app is not being looked at, and only when the setting allows. */
	const notify = (chatId: string, attention: Attention | null): void => {
		const window = getWindow();
		if (!attention || !store.get().agent.notify || !Notification.isSupported()) return;
		if (window && !window.isDestroyed() && appIsFocused()) return;
		const options = registry.options(chatId);
		const note = new Notification({ title: attention.title, body: attention.body });
		note.on("click", () => {
			const target = getWindow();
			if (!target || target.isDestroyed()) return;
			if (target.isMinimized()) target.restore();
			target.show();
			target.focus();
			if (options) target.webContents.send("chat:focus", { chatId, workspaceId: options.workspaceId });
		});
		// Held until closed: a notification nobody references can be collected, and its click lost.
		shown.add(note);
		note.on("close", () => shown.delete(note));
		note.show();
	};
	const contextOf = (chatId: string): AttentionContext | null => {
		const options = registry.options(chatId);
		if (!options) return null;
		const workspace = store.get().workspaces.find((w) => w.id === options.workspaceId);
		return { agent: options.agent, workspace: workspace?.name ?? "TeezOS" };
	};

	const registry: ChatRegistry = new ChatRegistry(factory, {
		event: (envelope) => {
			send("chat:event", envelope);
			mirror?.event(envelope.chatId, envelope.event);
			orchestrator.event(envelope.chatId, envelope.event);
			track(presence?.tracker.event(envelope.chatId, envelope.event));
			const context = contextOf(envelope.chatId);
			if (context) notify(envelope.chatId, attentionForEvent(envelope.event, context));
			// Only Claude reports a limit reset time; Antigravity chats are not resumed.
			if (context?.agent === "claude") autoContinue.event(envelope.chatId, envelope.event);
		},
		approval: (envelope) => {
			send("chat:approval", envelope);
			const approval: MirrorEvent = { kind: "mirror-approval", request: envelope.request };
			mirror?.event(envelope.chatId, approval);
			orchestrator.event(envelope.chatId, approval);
			track(presence?.tracker.waiting(envelope.chatId));
			const context = contextOf(envelope.chatId);
			if (context) notify(envelope.chatId, attentionForApproval(envelope.request, context));
		},
	});

	// Carries a Claude chat on by itself once the plan limit resets. Timers die with the chat or the app.
	const autoContinue: AutoContinue = new AutoContinue({
		now: () => Date.now(),
		setTimer: (fn, ms) => setTimeout(fn, ms),
		clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
		send: (chatId, text) => {
			const context = contextOf(chatId);
			if (context) track(presence?.tracker.sent(chatId, context.agent, context.workspace));
			return registry.send(chatId, text);
		},
		enabled: () => store.get().modules.chat.autoContinue,
		onChange: (change) => send("chat:pause", change),
	});
	registry.onClose((chatId) => {
		autoContinue.close(chatId);
		mirror?.closed(chatId);
		orchestrator.closed(chatId);
	});
	app.on("will-quit", () => autoContinue.disposeAll());
	store.onChange(() => autoContinue.settingsChanged());
	ipcMain.on("chat:cancel-pause", (_event, chatId: unknown) => {
		if (isText(chatId)) autoContinue.cancel(chatId);
	});

	// Claude Code's own model list, asked once per run (a failed ask is retried next time).
	let claudeModelsAsk: Promise<readonly ModelChoice[]> | null = null;
	const claudeModelChoices = (): Promise<readonly ModelChoice[]> => {
		if (claudeModelsAsk) return claudeModelsAsk;
		const located = locateClaude();
		if (!located.ok) return Promise.resolve(CLAUDE_CHOICES);
		const ask = listClaudeModels(query as unknown as ModelsQueryFn, located.path, homedir()).then((rows) => {
			if (!rows) claudeModelsAsk = null;
			return claudeChoicesFrom(rows);
		});
		claudeModelsAsk = ask;
		return ask;
	};
	ipcMain.handle("agents:claude-models", () => claudeModelChoices());
	ipcMain.handle("agents:codex-status", () => codexStatus({ locate: locateCodex, version: readCodexVersion, probe: (codexPath) => probeCodex(codexPath) }));

	ipcMain.handle("agents:agy-status", async () => {
		const agyPath = locateAgy();
		if (!agyPath) return { available: false, models: [] };
		return { available: true, models: await listModels(agyPath) };
	});

	// Claude's plan limits for the rails beside the composer; null hides them.
	// With no live session to ask (app start, a fresh chat), a probe asks instead: it sends no message.
	let probe: UsageProbe | null = null;
	const probeUsage = (): Promise<ClaudeUsage | null> => {
		const located = locateClaude();
		if (!located.ok) return Promise.resolve(null);
		probe ??= new UsageProbe({ query: query as unknown as QueryFn, claudePath: located.path, cwd: homedir(), now: () => Date.now() });
		return probe.get();
	};
	app.on("will-quit", () => probe?.dispose());
	ipcMain.handle("usage:get", async () => (await registry.usage()) ?? (await probeUsage()));
	ipcMain.handle("usage:agy-get", async () => {
		const agyPath = locateAgy();
		return agyPath ? fetchAgyUsage(agyPath) : null;
	});
	// Each read starts a Codex app-server, so answers are kept for two minutes.
	let codexUsageCache: { readonly at: number; readonly value: Promise<CodexUsage | null> } | null = null;
	const codexUsage = (): Promise<CodexUsage | null> => {
		if (codexUsageCache && Date.now() - codexUsageCache.at < 120_000) return codexUsageCache.value;
		const codexPath = locateCodex();
		const value = codexPath ? readCodexUsage(codexPath).catch(() => null) : Promise.resolve(null);
		codexUsageCache = { at: Date.now(), value };
		return value;
	};
	ipcMain.handle("usage:codex-get", () => codexUsage());

	ipcMain.handle("claude:status", () => {
		const located = locateClaude();
		return located.ok
			? { ok: true as const, path: located.path }
			: { ok: false as const, reason: located.reason };
	});

	const projectsRoot = join(homedir(), ".claude", "projects");
	const agyRoot = join(homedir(), ".gemini", "antigravity-cli");
	const transcriptRoots = { claude: projectsRoot, agy: agyRoot, codex: join(process.env["CODEX_HOME"] || join(homedir(), ".codex"), "sessions") };

	ipcMain.handle("sessions:list", async (_event, workspaceId: unknown) => {
		const workspace = store.get().workspaces.find((w) => w.id === workspaceId);
		if (!workspace) return [];
		const [claude, agy, codex] = await Promise.all([
			listSessions(projectsRoot, workspace.path),
			listAgySessions(agyRoot, workspace.path),
			listCodexSessions(transcriptRoots.codex, workspace.path, (provider, model) => providers?.modelOf(provider, model) ?? model),
		]);
		// The Helper's and Orchestrator workers' sessions are left out; an Orchestrator's is tagged, to reopen as one.
		return withRoles([...claude, ...agy, ...codex], (id) => sessionRoles.get(id)).sort((a, b) => b.modified - a.modified);
	});

	// Where a chat's transcript is, for "picking up from" in a chat with another AI.
	ipcMain.handle("sessions:transcript-file", async (_event, workspaceId: unknown, sessionId: unknown, agent: unknown): Promise<string | null> => {
		const workspace = store.get().workspaces.find((w) => w.id === workspaceId);
		if (!workspace || !isText(sessionId) || !isText(agent)) return null;
		return findTranscriptFile(agent, sessionId, workspace.path, transcriptRoots);
	});

	ipcMain.handle("sessions:transcript", async (_event, workspaceId: unknown, sessionId: unknown, agent?: unknown) => {
		const workspace = store.get().workspaces.find((w) => w.id === workspaceId);
		if (!workspace || !isText(sessionId)) return [];
		if (agent === "agy") return readAgyTranscript(agyRoot, sessionId);
		if (agent === "codex") {
			const file = await findTranscriptFile(agent, sessionId, workspace.path, transcriptRoots);
			return file ? readCodexTranscript(file) : [];
		}
		if (agent === "claude") return readTranscript(projectsRoot, workspace.path, sessionId);
		const claude = await readTranscript(projectsRoot, workspace.path, sessionId);
		return claude.length > 0 ? claude : readAgyTranscript(agyRoot, sessionId);
	});

	// To the Recycle Bin, never unlinked: a session deleted by mistake can be restored.
	// A chat tab closed just before still has its Claude process letting go of
	// the file (Windows refuses to move an open file), so a refusal is retried.
	ipcMain.handle("sessions:delete", async (_event, workspaceId: unknown, sessionId: unknown, agent?: unknown): Promise<SessionDeleteResult> => {
		const workspace = store.get().workspaces.find((w) => w.id === workspaceId);
		if (!workspace || !isText(sessionId)) return "missing";
		const target: SessionAgent = agent === "agy" || agent === "codex" ? agent : "claude";
		if (target === "agy") {
			try {
				return (await deleteAgySession(agyRoot, sessionId, (path) => shell.trashItem(path))) ? "deleted" : "missing";
			} catch {
				return "busy";
			}
		}
		for (let attempt = 1; ; attempt += 1) {
			try {
				if (target === "codex") {
					const file = await findTranscriptFile(target, sessionId, workspace.path, transcriptRoots);
					if (!file) return "missing";
					await shell.trashItem(file);
					return "deleted";
				}
				return (await deleteSession(projectsRoot, workspace.path, sessionId, (path) => shell.trashItem(path))) ? "deleted" : "missing";
			} catch {
				if (attempt >= DELETE_ATTEMPTS) return "busy";
				await new Promise((resolve) => setTimeout(resolve, DELETE_RETRY_MS));
			}
		}
	});

	const PERMISSIONS: Readonly<Record<AgentKind, readonly string[]>> = {
		claude: CLAUDE_PERMISSION_MODES,
		agy: ["ask", "plan", "accept-edits", "full-auto"],
		codex: CODEX_PERMISSION_MODES,
	};
	const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	/** Opens a chat from checked input; anything missing or invalid takes the user's defaults. */
	const openChat = (
		r: Record<string, unknown>,
		extra: { readonly role?: "lead" | "helper" | "worker"; readonly env?: Readonly<Record<string, string>>; readonly allowPermission?: boolean } = {},
	): { readonly chatId: string; readonly agent: AgentKind; readonly model: string; readonly permission: string; readonly effort: string; readonly workspace: string } | null => {
		const workspace = store.get().workspaces.find((w) => w.id === r["workspaceId"]);
		if (!workspace) return null;
		const defaults = store.get().agent;
		const agent: AgentKind = r["agent"] === "agy" || r["agent"] === "claude" || r["agent"] === "codex" ? r["agent"] : defaults.defaultAgent;
		const fallback = agentDefaults(agent, defaults);
		const model = isText(r["model"]) && isModelId(r["model"]) && (agent === "codex" || !r["model"].startsWith("api:")) ? r["model"] : fallback.model;
		const allowPermission = extra.allowPermission ?? true;
		const permission = allowPermission && isText(r["permission"]) && PERMISSIONS[agent].includes(r["permission"]) ? r["permission"] : fallback.permission;
		const effort = isEffort(agent, r["effort"]) ? r["effort"] : fallback.effort;

		const chatId = registry.create({
			workspaceId: workspace.id,
			cwd: workspace.path,
			agent,
			model,
			permission,
			effort,
			...(isText(r["resume"]) && SESSION.test(r["resume"]) ? { resume: r["resume"] } : {}),
			...(extra.role ? { role: extra.role } : {}),
			...(extra.env ? { env: extra.env } : {}),
		});
		if (registry.has(chatId)) {
			const role = extra.role;
			mirror?.opened(chatId, {
				agent,
				workspace: workspace.name,
				model: () => registry.options(chatId)?.model ?? model,
				// The phone nests a worker under its Lead (which can change: a Lead switching AI hands its workers on).
				links: () => ({ ...(role ? { role } : {}), leadId: role === "worker" ? orchestrator.leadOfWorker(chatId) : null }),
			});
		}
		return { chatId, agent, model, permission, effort, workspace: workspace.name };
	};

	// The TeezAI Lead's helpers. Who is ready changes rarely and asking spawns three CLIs: kept a minute.
	let providersCache: { readonly at: number; readonly value: Manifest["providers"] } | null = null;
	const readProviders = async (): Promise<Manifest["providers"]> => {
		if (providersCache && Date.now() - providersCache.at < 60_000) return providersCache.value;
		const agyPath = locateAgy();
		const [claude, codex, agyModels] = await Promise.all([
			checkClaude(),
			codexStatus({ locate: locateCodex, version: readCodexVersion, probe: (codexPath) => probeCodex(codexPath) }),
			agyPath ? listModels(agyPath) : Promise.resolve([]),
		]);
		const value: Manifest["providers"] = [
			{
				id: "claude",
				ready: claude.installed && claude.loggedIn,
				note: !claude.installed ? "not installed" : claude.loggedIn ? (claude.detail ?? "") : "not signed in",
				models: (await claudeModelChoices()).map((c) => ({ id: c.id, label: c.label })),
			},
			{ id: "codex", ready: codex.available, note: codex.available ? "" : codex.reason, models: codex.models },
			{ id: "agy", ready: agyModels.length > 0, note: agyPath ? (agyModels.length > 0 ? "" : "not signed in") : "not installed", models: agyModels },
		];
		providersCache = { at: Date.now(), value };
		return value;
	};

	const leadUsage = async (): Promise<PlanUsage & { readonly codexUsage: CodexUsage | null }> => {
		const agyPath = locateAgy();
		const [claudeUsage, agyUsage, codex] = await Promise.all([
			registry.usage().then((u) => u ?? probeUsage()).catch(() => null),
			agyPath ? fetchAgyUsage(agyPath).catch(() => null) : Promise.resolve(null),
			codexUsage(),
		]);
		return { claudeUsage, agyUsage, codexUsage: codex };
	};
	// The plans' latest figures, for the Lead's usage notes and the user's cap.
	// Refreshed in the background for usage notes, and awaited when stale (>60 s) before spawning/messaging a worker.
	let planSnapshot: PlanUsage | null = null;
	let planAt = 0;
	let planInFlight: Promise<PlanUsage | null> | null = null;
	const fetchFreshPlan = (): Promise<PlanUsage | null> => {
		planInFlight ??= leadUsage()
			.then(
				(u) => {
					planSnapshot = u;
					planAt = Date.now();
					return u;
				},
				() => planSnapshot,
			)
			.finally(() => {
				planInFlight = null;
			});
		return planInFlight;
	};
	const refreshPlan = (): void => {
		if (planSnapshot && Date.now() - planAt < 60_000) return;
		void fetchFreshPlan();
	};
	const ensureFreshPlan = (): Promise<PlanUsage | null> => {
		if (planSnapshot && Date.now() - planAt < 60_000) return Promise.resolve(planSnapshot);
		return fetchFreshPlan();
	};
	const checkWorkerCap = async (agent: PlanAgent, model: string): Promise<string | null> => {
		const keep = store.get().modules.chat.planKeep;
		if (capUsedPct(keep) === null) return null;
		const snap = await ensureFreshPlan();
		if (snap && isModelOverCap(snap, agent, model, keep)) {
			return `The user keeps ${keep}% of each plan and ${agent}${model ? `/${model}` : ""} is past it. Pick another AI (teezos status) or wait for its reset.`;
		}
		return null;
	};
	/** Per Lead chat: the band each plan window was last announced at. */
	const announcedBands = new Map<string, Map<string, number>>();

	const workerModels = (): NonNullable<Manifest["ownModels"]> => {
		const which = store.get().modules.chat.leadApiModels;
		if (which === "off" || !locateCodex()) return [];
		return (providers?.list() ?? [])
			.map((p) => ({ provider: p, local: isLocalProvider(p) }))
			.filter((p) => p.local || which === "all")
			.flatMap(({ provider, local }) => provider.models.map((m) => ({ id: apiModelId(provider.id, m.id), label: `${m.label}, ${provider.name}`, local })));
	};

	const orchestrator = new Orchestrator({
		create: async (options: WorkerCreate) => {
			const fallback = agentDefaults(options.agent, store.get().agent);
			const effectiveModel = workerModel(options.agent, options.model, fallback.model);
			// Codex's default can be one of the user's own models: the same rule as naming it.
			if (effectiveModel.startsWith("api:") && !workerModels().some((m) => m.id === effectiveModel)) {
				return { error: `Codex's default model here is ${effectiveModel}, which workers may not use. Name another with --model (teezos status).` };
			}
			const capError = await checkWorkerCap(options.agent, effectiveModel);
			if (capError) return { error: capError };
			// Workers get the stricter of their Lead's current mode and the user's default for that agent.
			const leadOpts = options.lead ? registry.options(options.lead) : undefined;
			const permission = leadOpts
				? capWorkerPermission(leadOpts.agent, leadOpts.permission, options.agent, fallback.permission)
				: fallback.permission;
			// A worker can use the connections too (the server is running: its Lead opened it).
			const token = serverUrl && cli && (connections?.enabled().length ?? 0) > 0 ? orchestrator.newToken(false) : null;
			const env = token && serverUrl && cli ? leadEnv(process.env, serverUrl, token, cli.dir, delimiter) : undefined;
			const made = openChat({ ...options, ...(effectiveModel ? { model: effectiveModel } : {}), permission }, { role: "worker", allowPermission: true, ...(env ? { env } : {}) });
			if (made && token) orchestrator.bindLead(token, made.chatId);
			// The Orchestrator registers the worker once this returns: tell the phone its Lead right after.
			if (made) setTimeout(() => mirror?.refresh(made.chatId), 0);
			if (!made) return { error: "That workspace is gone." };
			if (!registry.has(made.chatId)) return { error: `The ${options.agent} worker could not start. Is it installed and signed in? (teezos status)` };
			return made;
		},
		checkCap: (agent, model) => checkWorkerCap(agent, model || agentDefaults(agent, store.get().agent).model),
		send: (chatId, text) => {
			const context = contextOf(chatId);
			if (context) track(presence?.tracker.sent(chatId, context.agent, context.workspace));
			mirror?.event(chatId, { kind: "mirror-user", text });
			return registry.send(chatId, text);
		},
		stop: (chatId) => void registry.stop(chatId),
		close: (chatId) => {
			registry.close(chatId);
			track(presence?.tracker.closed(chatId));
			send("chat:closed", chatId);
		},
		workspaces: () => store.get().workspaces.map((w) => ({ id: w.id, name: w.name })),
		workspaceOf: (chatId) => registry.options(chatId)?.workspaceId,
		providers: readProviders,
		allowed: () => store.get().modules.chat.leadWorkers,
		ownModels: workerModels,
		usage: async () => {
			const u = await leadUsage();
			planSnapshot = u;
			planAt = Date.now();
			return u;
		},
		announce: (spawned) => send("chat:spawned", spawned),
	});

	// The phone's Agents tab shows every plan limit; it reads the same cached figures as the Lead's usage notes.
	mirror?.setUsageSource(async () => {
		const plan = await ensureFreshPlan();
		return plan ? mirrorUsageFrom(plan.claudeUsage, plan.agyUsage, plan.codexUsage ?? null, Date.now()) : null;
	});

	/** The chat the user has in front (the window says so as it changes), for `teezos chat`. */
	let focusedChatId: string | null = null;
	ipcMain.on("chat:focus", (_event, chatId: unknown) => {
		focusedChatId = isText(chatId) ? chatId : null;
	});
	const AGENT_NAME: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", agy: "Antigravity" };
	const peek = (asking: string): string => {
		const snapshot = focusedChatId && focusedChatId !== asking ? mirror?.snapshots().find((s) => s.id === focusedChatId) : undefined;
		return formatPeek(snapshot ? { ...snapshot, agent: AGENT_NAME[snapshot.agent] ?? snapshot.agent } : null);
	};

	/** The `teezos` command and its server, started with the first Lead. */
	let cli: CliPaths | null = null;
	let serverUrl: string | null = null;
	let orchestratorUrl: Promise<string> | null = null;
	const ensureOrchestrator = (): Promise<string> => {
		orchestratorUrl ??= (async () => {
			cli = await installCli(homedir(), process.execPath);
			const server = await startOrchestratorServer(
				orchestrator,
				connections
					? {
							toolsList: () => connections.toolsList(),
							has: (id) => connections.enabled().some((c) => c.id === id),
							run: (id, rest) => connections.run(id, rest),
						}
					: undefined,
				peek,
			);
			app.on("will-quit", () => server.close());
			serverUrl = server.url;
			return server.url;
		})().catch((cause: unknown) => {
			orchestratorUrl = null;
			throw cause;
		});
		return orchestratorUrl;
	};

	ipcMain.handle("chat:create", async (_event, request: unknown) => {
		if (typeof request !== "object" || request === null) return null;
		const r = request as Record<string, unknown>;
		const lead = r["role"] === "lead";
		const helper = r["role"] === "helper";
		// A token for the Lead (workers, connections, the chat in front), the Helper (the chat in front, connections) or any chat while a connection is on.
		const wantsToken = lead || helper || (connections?.enabled().length ?? 0) > 0;
		let env: Record<string, string> | undefined;
		let token: string | null = null;
		if (wantsToken) {
			try {
				const url = await ensureOrchestrator();
				token = orchestrator.newToken(lead, helper);
				env = leadEnv(process.env, url, token, cli?.dir ?? "", delimiter);
			} catch {
				// No `teezos` command this time (the folder could not be written): the chat still runs.
			}
		}
		const made = openChat(r, { ...(lead ? { role: "lead" as const } : helper ? { role: "helper" as const } : {}), ...(env ? { env } : {}) });
		if (made && token) orchestrator.bindLead(token, made.chatId);
		if (made && lead && isText(r["inheritLead"]) && r["inheritLead"]) {
			if (orchestrator.adopt(r["inheritLead"], made.chatId) > 0) mirror?.refreshAll();
			const prevBands = announcedBands.get(r["inheritLead"]);
			if (prevBands) announcedBands.set(made.chatId, new Map(prevBands));
		}
		return made?.chatId ?? null;
	});

	ipcMain.on("chat:send", (_event, chatId: unknown, text: unknown, images: unknown) => {
		if (!isText(chatId) || !isText(text)) return;
		const pictures = validateImages(images);
		if (pictures === null) {
			// "bad-image" refuses this one message; a turn already running carries on.
			send("chat:event", { chatId, event: { kind: "run-error", sessionId: "", reason: "bad-image", message: "Images must be PNG, JPEG, GIF or WebP, at most 5 of them and under 5 MB each once encoded." } });
			return;
		}
		if (!text.trim() && pictures.length === 0) return;
		// Tracked before sending: an agent that fails to start reports run-error
		// synchronously, inside send, and that must find the chat to clear it.
		const context = contextOf(chatId);
		if (context) track(presence?.tracker.sent(chatId, context.agent, context.workspace));
		autoContinue.userSent(chatId);
		// Before the send: an agent that fails to start reports it inside send, after the message.
		mirror?.event(chatId, { kind: "mirror-user", text: text.trim() || "Image" });
		orchestrator.event(chatId, { kind: "mirror-user", text: text.trim() || "Image" });
		// A Lead hears about a plan running low with its next message, so it doesn't have to ask.
		let outgoing = text.trim();
		if (registry.options(chatId)?.role === "lead") {
			refreshPlan();
			if (planSnapshot) {
				const announced = announcedBands.get(chatId) ?? new Map<string, number>();
				announcedBands.set(chatId, announced);
				const note = usageNotice(planWindows(planSnapshot), announced, store.get().modules.chat.planKeep || null);
				if (note) outgoing = outgoing ? `${note}\n\n${outgoing}` : note;
			}
		}
		if (registry.send(chatId, outgoing, pictures)) return;
		track(presence?.tracker.closed(chatId));
		// The window thinks this chat is alive; say otherwise, or it waits forever.
		send("chat:event", {
			chatId,
			event: { kind: "run-error", sessionId: "", reason: "chat-closed", message: "This chat is no longer running. Start a new one with +." },
		});
	});

	ipcMain.on("chat:approve", (_event, chatId: unknown, id: unknown, decision: unknown, updatedInput?: unknown) => {
		if (!isText(chatId) || !isText(id)) return;
		if (decision !== "allow" && decision !== "deny") return;
		const parsedInput =
			typeof updatedInput === "object" && updatedInput !== null && !Array.isArray(updatedInput)
				? (updatedInput as Record<string, unknown>)
				: undefined;
		registry.approve(chatId, id, decision, parsedInput);
		mirror?.event(chatId, { kind: "mirror-decided", requestId: id, decision });
		orchestrator.event(chatId, { kind: "mirror-decided", requestId: id, decision });
		track(presence?.tracker.approved(chatId));
	});

	// The phone's commands, through the mirror: the same paths as the window's own,
	// and the window is told, so it shows the message or settles the card.
	mirror?.handleCommands((command) => {
		const { chatId } = command;
		if (!registry.has(chatId)) return;
		switch (command.type) {
			case "send": {
				// Pictures checked again with the composer's rules; Codex refuses them with a notice the phone sees.
				const plan = planRemoteSend(command, registry.options(chatId)?.agent);
				if (!plan.ok) {
					mirror.event(chatId, { kind: "mirror-notice", text: plan.notice });
					break;
				}
				const context = contextOf(chatId);
				if (context) track(presence?.tracker.sent(chatId, context.agent, context.workspace));
				autoContinue.userSent(chatId);
				const shown = plan.shown.length > 0 ? { images: plan.shown } : {};
				mirror.event(chatId, { kind: "mirror-user", text: plan.text, ...shown });
				orchestrator.event(chatId, { kind: "mirror-user", text: plan.text || "Image" });
				send("chat:remote", { chatId, kind: "user", text: plan.text, ...shown });
				registry.send(chatId, plan.text, plan.images);
				break;
			}
			case "stop":
				void registry.stop(chatId);
				break;
			case "approve":
				// Already answered at the PC: the phone's tap came too late.
				if (!mirror.pendingApproval(chatId, command.requestId)) break;
				registry.approve(chatId, command.requestId, command.decision, command.updatedInput);
				mirror.event(chatId, { kind: "mirror-decided", requestId: command.requestId, decision: command.decision });
				orchestrator.event(chatId, { kind: "mirror-decided", requestId: command.requestId, decision: command.decision });
				send("chat:remote", { chatId, kind: "decided", requestId: command.requestId, decision: command.decision });
				track(presence?.tracker.approved(chatId));
				break;
		}
	});

	ipcMain.on("chat:stop", (_event, chatId: unknown) => {
		if (isText(chatId)) void registry.stop(chatId);
	});

	ipcMain.on("chat:close", (_event, chatId: unknown) => {
		if (!isText(chatId)) return;
		registry.close(chatId);
		track(presence?.tracker.closed(chatId));
	});

	ipcMain.handle("chat:set-model", (_event, chatId: unknown, model: unknown) => {
		if (!isText(chatId) || !isText(model) || !isModelId(model)) return undefined;
		// A Codex thread stays with the provider it started on: another one needs a new chat.
		const current = registry.options(chatId)?.model;
		if (current !== undefined && !sameProvider(current, model)) throw new Error("That model needs a new chat.");
		return registry.setModel(chatId, model);
	});

	// Checked against the chat's own agent: Antigravity has no "max", Claude no bare "".
	ipcMain.handle("chat:set-effort", (_event, chatId: unknown, effort: unknown) => {
		if (!isText(chatId)) return;
		const agent = registry.options(chatId)?.agent;
		if (agent && isEffort(agent, effort)) return registry.setEffort(chatId, effort);
	});

	ipcMain.handle("chat:set-permission", (_event, chatId: unknown, mode: unknown) => {
		if (!isText(chatId) || !isText(mode)) throw new Error("Invalid permission request.");
		const agent = registry.options(chatId)?.agent;
		if (!agent || !PERMISSIONS[agent].includes(mode)) throw new Error(`Unsupported permission mode: ${mode}`);
		return registry.setPermissionMode(chatId, mode);
	});

	ipcMain.handle("chat:commands", (_event, chatId: unknown) => {
		if (!isText(chatId) || chatId.length > 64) return [];
		return registry.commands(chatId);
	});

	return registry;
}
