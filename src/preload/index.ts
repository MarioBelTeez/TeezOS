import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { UiEvent } from "../main/claude/events.ts";
import type { ApprovalRequest } from "../main/claude/service.ts";
import type { UpdateStatus } from "../main/update/updater.ts";
import type { StartupAnimationId, StartupSettings } from "../shared/startup-experience.ts";
import type { Settings, Workspace, LayoutSettings, AgentSettings, UpdateSettings } from "../main/settings/store.ts";
import type { ModulesPatch, ShellChoice } from "../shared/modules.ts";
import type { Preset } from "../shared/presets.ts";
import type { PanelKind } from "../shared/desks.ts";
import type { FileContent, ListResult, ModelContent, WriteResult } from "../main/workspace/files.ts";
import type { GitCommit, GitStatus } from "../main/workspace/git.ts";
import type { FsChange } from "../main/workspace/watcher.ts";
import type { AgentKind, SlashCommandInfo } from "../main/agents/registry.ts";
import type { PauseChange } from "../main/agents/auto-continue.ts";
import type { BtwEvent } from "../main/agents/btw-service.ts";
import type { SearchHit } from "../main/workspace/search.ts";
import type { GitResult } from "../main/workspace/git-write.ts";
import type { FeedItem, FeedKind } from "../shared/feed.ts";
import type { EngineId, EngineStatus, FeedPrefs } from "../shared/feed-engine.ts";
import type { VaultSource } from "../shared/feed-history.ts";
import type { VoiceStatus } from "../shared/voice.ts";
import type { SpeakResult, VoicesResult } from "../main/voice/elevenlabs.ts";
import type { KokoroProgress } from "../main/voice/kokoro-model.ts";
import type { ModelChoices } from "../main/ipc/feed.ts";
import type { AgyUsage, ClaudeUsage } from "../shared/usage.ts";
import type { ChatSpawned, WorkerWorktree } from "../shared/orchestrator.ts";
import type { ConnectionsState, RegistryResult } from "../main/ipc/connections.ts";
import type { ProvidersState } from "../main/ipc/providers.ts";
import type { ProviderTest } from "../main/providers/manager.ts";
import type { ExtrasStatus, InstallResult, LoginResult, ProviderId, ProviderState } from "../main/agents/setup.ts";
import type { DraftPreview, SkillResult } from "../main/feed/skills.ts";
import type { HistoryItem, SessionSummary } from "../main/sessions/history.ts";
import type { SessionSearchHit } from "../main/sessions/search.ts";
import type { SessionDeleteResult } from "../main/ipc/chat.ts";
import type { WorktreeDiff, WorktreeInfo, WorktreeResult } from "../main/workspace/worktree.ts";
import type { CheckpointDiff, CheckpointInfo, CheckpointResult } from "../main/workspace/checkpoints.ts";
import type { SkillDetail, SkillScope, SkillTarget, SkillsOverview } from "../main/skills/manager.ts";
import type { DoctorReport } from "../main/system/doctor.ts";
import type { TerminalInfo, TerminalProfile } from "../main/terminal/service.ts";
import type { GhStatus } from "../shared/github-cli.ts";
import type { NoteView, VaultIndex } from "../main/brain/vault.ts";
import type { BrainHit } from "../main/brain/search.ts";
import type { ServerOverview } from "../main/ipc/server.ts";
import type { JobView, RunItem } from "../main/ipc/automations.ts";
import type { Health, Run } from "../../runner/src/types.ts";
import type {
	BrowserAction,
	BrowserDownload,
	BrowserDownloadAsk,
	BrowserForwardedKey,
	BrowserFound,
	BrowserPermissionRequest,
	BrowserRefused,
	BrowserShortcut,
	BrowserTabState,
	Rect,
} from "../main/browser/manager.ts";

/**
 * The entire surface the renderer is allowed to touch. Every addition here is
 * a hole in the sandbox, so each one stays narrow and typed: the renderer asks
 * for an action, the main process decides whether it is allowed.
 */

export type ClaudeStatus =
	| { readonly ok: true; readonly path: string }
	| { readonly ok: false; readonly reason: string };

export type ChatEvent = { readonly chatId: string; readonly event: UiEvent };
export type ChatPause = PauseChange;
export type ChatApproval = { readonly chatId: string; readonly request: ApprovalRequest };
/** Something done to a chat from the phone (Phone mirror), for the window to show. */
export type ChatRemote =
	/** `images`: pictures sent with it (data: URLs, small copies when the phone made them). */
	| { readonly chatId: string; readonly kind: "user"; readonly text: string; readonly images?: readonly string[] }
	| { readonly chatId: string; readonly kind: "decided"; readonly requestId: string; readonly decision: "allow" | "deny" };
export type MirrorState = { readonly status: "off" | "connecting" | "connected" | "error"; readonly detail: string };
export type MirrorStatus = { readonly enabled: boolean; readonly hasToken: boolean; readonly state: MirrorState };
export type MirrorToken = { readonly token: string; readonly file: string; readonly command: string };
export type FsChangeEvent = FsChange & { readonly workspaceId: string };

export type ServerResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export type CreateChatRequest = {
	readonly workspaceId: string;
	readonly agent?: AgentKind;
	readonly model?: string;
	readonly permission?: string;
	readonly effort?: string;
	readonly resume?: string;
	/** "lead": a Teez Orchestrator chat, given the `teezos` command to start workers. "helper": the TeezAI Helper chat. */
	readonly role?: "lead" | "helper";
	/** When continuing a Lead chat (AI switch / resume), adopt its existing workers. */
	readonly inheritLead?: string;
	/** True or a slug name to create and run inside an isolated git worktree. */
	readonly worktree?: boolean | string;
	/** Open a chat attached to an already-created managed git worktree. */
	readonly existingWorktree?: WorkerWorktree;
};

/** Subscribe to a channel; returns the unsubscribe function React needs. */
function on<T>(channel: string, handler: (payload: T) => void): () => void {
	const listener = (_: unknown, payload: T): void => handler(payload);
	ipcRenderer.on(channel, listener);
	return () => ipcRenderer.removeListener(channel, listener);
}

const teez = {
	/** process.platform: "win32", "darwin" or "linux". */
	platform: process.platform as string,
	app: {
		info: (): Promise<{ version: string; electron: string; platform: string; userData: string }> =>
			ipcRenderer.invoke("app:info"),
		/** Start at login. Pass nothing to read; null in a dev run. */
		loginItem: (enable?: boolean): Promise<boolean | null> => ipcRenderer.invoke("app:login-item", enable),
		/** Open the app's logs folder in the system file manager. */
		openLogs: (): Promise<void> => ipcRenderer.invoke("app:open-logs"),
		/** Open or reveal a local/relative file link resolved against the active workspace or vault. */
		openLocalLink: (request: {
			readonly href: string;
			readonly base: "workspace" | "vault";
			readonly notePath?: string;
			readonly reveal?: boolean;
		}): Promise<void> => ipcRenderer.invoke("app:open-local-link", request),
	},
	/**
	 * Voice: recordings transcribed in the main process (Groq Whisper), spoken
	 * replies through ElevenLabs, a long reply's spoken summary (Groq). Keys go
	 * in and never come back; the window learns only whether one is saved.
	 */
	voice: {
		available: (): Promise<boolean> => ipcRenderer.invoke("voice:available"),
		status: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:status"),
		transcribe: (audio: Uint8Array, mime: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> =>
			ipcRenderer.invoke("voice:transcribe", audio, mime),
		setElevenKey: (key: string): Promise<{ ok: true } | { ok: false; message: string }> => ipcRenderer.invoke("voice:set-elevenlabs-key", key),
		elevenSpeak: (text: string, voiceId: string, rate: number): Promise<SpeakResult> => ipcRenderer.invoke("voice:eleven-speak", text, voiceId, rate),
		elevenVoices: (): Promise<VoicesResult> => ipcRenderer.invoke("voice:eleven-voices"),
		summarize: (text: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> => ipcRenderer.invoke("voice:summarize", text),
		/** Kokoro's model: downloaded on demand into the data folder, read back through teez-voice://. */
		kokoroDownload: (variant: "gpu" | "cpu", voices?: readonly string[]): Promise<KokoroProgress> => ipcRenderer.invoke("voice:kokoro-download", variant, voices),
		kokoroRemove: (): Promise<void> => ipcRenderer.invoke("voice:kokoro-remove"),
		onKokoroProgress: (handler: (progress: KokoroProgress) => void) => on("voice:kokoro-progress", handler),
		/** Kokoro's voices, each a small file next to the shared model: which are here, download some, remove some. */
		kokoroVoices: (): Promise<string[]> => ipcRenderer.invoke("voice:kokoro-voices"),
		kokoroVoicesDownload: (ids: readonly string[]): Promise<KokoroProgress> => ipcRenderer.invoke("voice:kokoro-voices-download", ids),
		kokoroVoicesRemove: (ids: readonly string[]): Promise<boolean> => ipcRenderer.invoke("voice:kokoro-voices-remove", ids),
		onKokoroVoicesProgress: (handler: (progress: KokoroProgress) => void) => on("voice:kokoro-voices-progress", handler),
	},
	window: {
		/** Tells the main process how many files are unsaved, so closing can ask first. */
		reportUnsaved: (count: number): void => ipcRenderer.send("editor:unsaved", count),
		minimize: (): void => ipcRenderer.send("window:minimize"),
		toggleMaximize: (): void => ipcRenderer.send("window:toggle-maximize"),
		close: (): void => ipcRenderer.send("window:close"),
	},
	settings: {
		get: (): Promise<Settings> => ipcRenderer.invoke("settings:get"),
		update: (patch: {
			readonly onboardingCompleted?: boolean;
			readonly layout?: Partial<LayoutSettings>;
			readonly agent?: Partial<AgentSettings>;
			readonly modules?: ModulesPatch;
			readonly presets?: readonly Preset[];
			readonly updates?: Partial<UpdateSettings>;
			readonly startup?: Partial<StartupSettings>;
		}): Promise<Settings> => ipcRenderer.invoke("settings:update", patch),
		onChange: (handler: (settings: Settings) => void) => on("settings:changed", handler),
	},
	startup: {
		/** The interface is drawn: the startup animation, if one is playing, may give way. */
		appReady: (): void => ipcRenderer.send("startup:app-ready"),
		/** Plays an animation full screen, with the sound settings as they are. Resolves when it has closed. */
		preview: (animation: StartupAnimationId): Promise<void> => ipcRenderer.invoke("startup:preview", animation),
	},
	workspaces: {
		/** Opens the folder picker in the main process. */
		pin: (): Promise<Workspace | null> => ipcRenderer.invoke("workspace:pin-dialog"),
		unpin: (id: string): Promise<void> => ipcRenderer.invoke("workspace:unpin", id),
		activate: (id: string): Promise<void> => ipcRenderer.invoke("workspace:activate", id),
		reorder: (ids: readonly string[]): Promise<void> => ipcRenderer.invoke("workspace:reorder", ids),
		reveal: (id: string, path: string): Promise<void> =>
			ipcRenderer.invoke("workspace:reveal", id, path),
		/** The folder's logo as a data URL, or null for initials. */
		icon: (id: string): Promise<{ readonly dataUrl: string; readonly source: string } | null> => ipcRenderer.invoke("workspace:icon", id),
		/** A native picker; the image is copied into the app's data folder. */
		pickIcon: (id: string): Promise<{ ok: true } | { ok: false; reason: string }> => ipcRenderer.invoke("workspace:pick-icon", id),
		/** "logo" forgets a picked image and uses the folder's own; "initials" shows letters. */
		iconMode: (id: string, mode: "logo" | "initials"): Promise<void> => ipcRenderer.invoke("workspace:icon-mode", id, mode),
	},
	files: {
		list: (id: string, path: string): Promise<ListResult> => ipcRenderer.invoke("files:list", id, path),
		read: (id: string, path: string): Promise<FileContent> => ipcRenderer.invoke("files:read", id, path),
		/** The bytes of a .glb, .gltf, .stl or .obj, for Canvas. */
		readModel: (id: string, path: string): Promise<ModelContent> => ipcRenderer.invoke("files:read-model", id, path),
		write: (id: string, path: string, content: string): Promise<WriteResult> =>
			ipcRenderer.invoke("files:write", id, path, content),
		create: (id: string, path: string, kind: "file" | "dir"): Promise<WriteResult> =>
			ipcRenderer.invoke("files:create", id, path, kind),
		rename: (id: string, from: string, to: string): Promise<WriteResult> =>
			ipcRenderer.invoke("files:rename", id, from, to),
		/** Asks for confirmation in a native dialog before anything is deleted. */
		delete: (id: string, path: string): Promise<WriteResult> => ipcRenderer.invoke("files:delete", id, path),
		/** Every file path in the workspace (respecting .gitignore), for quick open. */
		index: (id: string): Promise<string[]> => ipcRenderer.invoke("files:index", id),
		search: (
			id: string,
			query: string,
			options: { readonly caseSensitive: boolean; readonly regex: boolean },
		): Promise<SearchHit[]> => ipcRenderer.invoke("files:search", id, query, options),
		onChange: (handler: (change: FsChangeEvent) => void) => on("fs:changed", handler),
		/** The disk path of a dropped file ("" when it has none). Electron 44 has no File.path. */
		pathFor: (file: File): string => webUtils.getPathForFile(file),
	},
	git: {
		status: (id: string): Promise<GitStatus | null> => ipcRenderer.invoke("git:status", id),
		head: (id: string, path: string): Promise<string | null> => ipcRenderer.invoke("git:head", id, path),
		log: (id: string): Promise<GitCommit[]> => ipcRenderer.invoke("git:log", id),
		/** Stages and commits exactly these paths — never everything. */
		commit: (id: string, paths: readonly string[], message: string): Promise<GitResult> =>
			ipcRenderer.invoke("git:commit", id, paths, message),
		push: (id: string): Promise<GitResult> => ipcRenderer.invoke("git:push", id),
		pull: (id: string): Promise<GitResult> => ipcRenderer.invoke("git:pull", id),
	},
	worktrees: {
		list: (workspaceId: string): Promise<WorktreeInfo[]> => ipcRenderer.invoke("worktrees:list", workspaceId),
		create: (workspaceId: string, name?: string, baseBranch?: string): Promise<WorktreeResult<WorktreeInfo>> =>
			ipcRenderer.invoke("worktrees:create", workspaceId, name, baseBranch),
		diff: (workspaceId: string, worktreeId: string): Promise<WorktreeResult<WorktreeDiff>> =>
			ipcRenderer.invoke("worktrees:diff", workspaceId, worktreeId),
		merge: (
			workspaceId: string,
			worktreeId: string,
			autoCommitMessage?: string,
		): Promise<WorktreeResult<{ mergedBranch: string; commit: string; summary: string }>> =>
			ipcRenderer.invoke("worktrees:merge", workspaceId, worktreeId, autoCommitMessage),
		remove: (workspaceId: string, worktreeId: string, force?: boolean): Promise<WorktreeResult<void>> =>
			ipcRenderer.invoke("worktrees:remove", workspaceId, worktreeId, force === true),
	},
	checkpoints: {
		list: (workspaceId: string): Promise<CheckpointInfo[]> => ipcRenderer.invoke("checkpoints:list", workspaceId),
		create: (workspaceId: string, label: string): Promise<CheckpointResult<CheckpointInfo>> =>
			ipcRenderer.invoke("checkpoints:create", workspaceId, label),
		diff: (workspaceId: string, checkpointId: string): Promise<CheckpointResult<CheckpointDiff>> =>
			ipcRenderer.invoke("checkpoints:diff", workspaceId, checkpointId),
		restore: (
			workspaceId: string,
			checkpointId: string,
		): Promise<CheckpointResult<{ safetyCheckpoint: CheckpointInfo | null; restoredFiles: number; removedFiles: number }>> =>
			ipcRenderer.invoke("checkpoints:restore", workspaceId, checkpointId),
		remove: (workspaceId: string, checkpointId: string): Promise<CheckpointResult<void>> =>
			ipcRenderer.invoke("checkpoints:delete", workspaceId, checkpointId),
	},
	chat: {
		claudeStatus: (): Promise<ClaudeStatus> => ipcRenderer.invoke("claude:status"),
		create: (request: CreateChatRequest): Promise<string | null> => ipcRenderer.invoke("chat:create", request),
		worktree: (chatId: string): Promise<WorkerWorktree | null> => ipcRenderer.invoke("chat:worktree", chatId),
		send: (chatId: string, text: string, images?: readonly { mediaType: string; data: string }[]): void =>
			ipcRenderer.send("chat:send", chatId, text, images ?? []),
		approve: (chatId: string, id: string, decision: "allow" | "deny", updatedInput?: Record<string, unknown>): void =>
			ipcRenderer.send("chat:approve", chatId, id, decision, updatedInput),
		stop: (chatId: string): void => ipcRenderer.send("chat:stop", chatId),
		/** The chat in front of the user (null for none), for the TeezAI Helper's `teezos chat`. */
		focus: (chatId: string | null): void => ipcRenderer.send("chat:focus", chatId),
		close: (chatId: string): void => ipcRenderer.send("chat:close", chatId),
		setModel: (chatId: string, model: string): Promise<void> =>
			ipcRenderer.invoke("chat:set-model", chatId, model),
		setPermission: (chatId: string, mode: string): Promise<void> =>
			ipcRenderer.invoke("chat:set-permission", chatId, mode),
		setEffort: (chatId: string, effort: string): Promise<void> => ipcRenderer.invoke("chat:set-effort", chatId, effort),
		/** The chat's slash commands with descriptions; empty before its first message. */
		commands: (chatId: string): Promise<SlashCommandInfo[]> => ipcRenderer.invoke("chat:commands", chatId),
		onEvent: (handler: (event: ChatEvent) => void) => on("chat:event", handler),
		onApproval: (handler: (approval: ChatApproval) => void) => on("chat:approval", handler),
		/** A message sent, or an approval answered, from the phone. */
		onRemote: (handler: (remote: ChatRemote) => void) => on("chat:remote", handler),
		/** A worker the TeezAI Lead opened: it gets a tab like any chat. */
		onSpawned: (handler: (spawned: ChatSpawned) => void) => on("chat:spawned", handler),
		/** A chat closed by the main process (e.g. `teezos close ID`): drop its tab. */
		onClosed: (handler: (chatId: string) => void) => on("chat:closed", handler),
		/** A chat is waiting for a plan limit to reset, was resumed by itself, or its wait ended. */
		onPause: (handler: (change: ChatPause) => void) => on("chat:pause", handler),
		/** Cancel the chat's automatic continue. */
		cancelPause: (chatId: string): void => ipcRenderer.send("chat:cancel-pause", chatId),
		/** A click on a "finished" or "waiting" notification: show that chat. */
		onFocus: (handler: (target: { readonly chatId: string; readonly workspaceId: string }) => void) => on("chat:focus", handler),
	},
	btw: {
		/** A side question about the chat; its answer streams as events under the returned id. */
		ask: (chatId: string, question: string): Promise<string | { readonly error: string }> =>
			ipcRenderer.invoke("btw:ask", chatId, question),
		cancel: (btwId: string): void => ipcRenderer.send("btw:cancel", btwId),
		onEvent: (handler: (event: BtwEvent) => void) => on("btw:event", handler),
	},
	terminal: {
		create: (request: {
			readonly workspaceId: string;
			readonly profile: TerminalProfile;
			readonly cols: number;
			readonly rows: number;
			readonly vmid?: number;
			readonly shell?: ShellChoice;
			/** For "claude-resume-remote": the Claude session to hand over to the phone. */
			readonly sessionId?: string;
		}): Promise<TerminalInfo | { readonly error: string } | null> => ipcRenderer.invoke("terminal:create", request),
		/** What the automatic shell is here and whether Git Bash is installed, for Settings → Terminal. */
		shells: (): Promise<{ readonly auto: string; readonly gitBash: boolean }> => ipcRenderer.invoke("terminal:shells"),
		write: (id: string, data: string): void => ipcRenderer.send("terminal:write", id, data),
		resize: (id: string, cols: number, rows: number): void => ipcRenderer.send("terminal:resize", id, cols, rows),
		kill: (id: string): void => ipcRenderer.send("terminal:kill", id),
		onData: (handler: (payload: { readonly id: string; readonly data: string }) => void) => on("terminal:data", handler),
		onExit: (handler: (payload: { readonly id: string; readonly exitCode: number }) => void) => on("terminal:exit", handler),
	},
	brain: {
		index: (): Promise<(VaultIndex & { readonly root: string }) | null> => ipcRenderer.invoke("brain:index"),
		note: (path: string): Promise<NoteView | null> => ipcRenderer.invoke("brain:note", path),
		search: (query: string, deep: boolean): Promise<{ hits: BrainHit[]; engine: string }> =>
			ipcRenderer.invoke("brain:search", query, deep),
		openInObsidian: (path: string): Promise<void> => ipcRenderer.invoke("brain:open-in-obsidian", path),
		defaultStarterPath: (): Promise<{
			readonly parentDir: string;
			readonly folderName: string;
			readonly path: string;
			readonly exists: boolean;
		}> => ipcRenderer.invoke("brain:default-starter-path"),
		pickExisting: (): Promise<{ readonly ok: true; readonly workspace: Workspace } | { readonly ok: false; readonly reason: string }> =>
			ipcRenderer.invoke("brain:pick-existing"),
		pickParentDir: (
			folderName?: string,
		): Promise<{ readonly parentDir: string; readonly folderName: string; readonly path: string } | null> =>
			ipcRenderer.invoke("brain:pick-parent-dir", folderName),
		createStarter: (options: {
			readonly parentDir?: string | undefined;
			readonly folderName?: string | undefined;
			readonly targetDir?: string | undefined;
			readonly userName?: string | undefined;
			readonly goals?: readonly string[] | undefined;
			readonly useCases?: readonly string[] | undefined;
		}): Promise<{ readonly ok: true; readonly workspace: Workspace; readonly createdFiles: number } | { readonly ok: false; readonly reason: string }> =>
			ipcRenderer.invoke("brain:create-starter", options),
		personalizeStarter: (options: {
			readonly userName?: string | undefined;
			readonly goals?: readonly string[] | undefined;
			readonly useCases?: readonly string[] | undefined;
		}): Promise<{ readonly ok: boolean; readonly reason?: string }> =>
			ipcRenderer.invoke("brain:personalize-starter", options),
	},
	server: {
		/** A click on a server notification. */
		onOpen: (handler: () => void) => on("server:open", handler),
		status: (): Promise<{ configured: boolean; baseUrl: string | null; node: string | null; tokenId: string | null }> =>
			ipcRenderer.invoke("server:status"),
		/** Creates a limited API token over `ssh <alias>` and pins the certificate. */
		setup: (alias: string): Promise<ServerResult<string>> => ipcRenderer.invoke("server:setup", alias),
		disconnect: (): Promise<void> => ipcRenderer.invoke("server:disconnect"),
		overview: (): Promise<ServerResult<ServerOverview>> => ipcRenderer.invoke("server:overview"),
		/** Asks for confirmation in a native dialog, except for start. */
		guestAction: (type: "lxc" | "qemu", vmid: number, action: "start" | "stop" | "shutdown" | "reboot"): Promise<ServerResult<string>> =>
			ipcRenderer.invoke("server:guest-action", type, vmid, action),
		backupNow: (vmid: number, storage: string): Promise<ServerResult<string>> => ipcRenderer.invoke("server:backup-now", vmid, storage),
		hostAction: (action: "reboot" | "shutdown"): Promise<ServerResult<string>> => ipcRenderer.invoke("server:host-action", action),
	},
	automations: {
		status: (): Promise<{ configured: boolean; baseUrl: string | null }> => ipcRenderer.invoke("auto:status"),
		/** Reads the runner's token and certificate over `ssh <alias> pct exec <vmid>`. */
		connect: (alias: string, vmid: number): Promise<ServerResult<string>> => ipcRenderer.invoke("auto:connect", alias, vmid),
		disconnect: (): Promise<void> => ipcRenderer.invoke("auto:disconnect"),
		health: (): Promise<ServerResult<Health>> => ipcRenderer.invoke("auto:health"),
		jobs: (): Promise<ServerResult<JobView[]>> => ipcRenderer.invoke("auto:jobs"),
		saveJob: (id: string | null, job: unknown): Promise<ServerResult<JobView>> => ipcRenderer.invoke("auto:save-job", id, job),
		/** Asks for confirmation in a native dialog. */
		deleteJob: (id: string, name: string): Promise<ServerResult<unknown>> => ipcRenderer.invoke("auto:delete-job", id, name),
		runJob: (id: string): Promise<ServerResult<Run>> => ipcRenderer.invoke("auto:run-job", id),
		runs: (jobId: string | null): Promise<ServerResult<Run[]>> => ipcRenderer.invoke("auto:runs", jobId),
		run: (runId: string): Promise<ServerResult<{ run: Run; items: RunItem[] }>> => ipcRenderer.invoke("auto:run", runId),
		cancelRun: (runId: string): Promise<ServerResult<unknown>> => ipcRenderer.invoke("auto:cancel-run", runId),
		setClaudeToken: (token: string): Promise<ServerResult<unknown>> => ipcRenderer.invoke("auto:set-claude-token", token),
		onOpenRun: (handler: (runId: string) => void) => on("auto:open-run", handler),
	},
	edit: {
		/** Pastes the clipboard into whatever has focus, as Ctrl+V does; `panel` when that is in the panel's own window. */
		paste: (panel?: PanelKind | undefined): void => ipcRenderer.send("edit:paste", panel ?? null),
	},
	nav: {
		/** Windows' browser-back / browser-forward mouse buttons, with the pointer's place in the window; `panel` when that is a panel's own window. */
		onCommand: (handler: (command: { readonly direction: "back" | "forward"; readonly x: number; readonly y: number; readonly panel?: PanelKind }) => void) => on("nav:command", handler),
	},
	/** Panels in windows of their own. The page opens them itself, with window.open, once the main process has agreed. */
	popouts: {
		/** What to pass to window.open for this panel, or null when it may not have a window. */
		prepare: (panel: PanelKind, restoring: boolean): Promise<{ readonly url: string; readonly name: string } | null> => ipcRenderer.invoke("popouts:prepare", panel, restoring),
		/** The panels that were in their own window when the app closed. */
		reopenable: (): Promise<readonly PanelKind[]> => ipcRenderer.invoke("popouts:reopenable"),
		/** The panel is drawn: show its window. */
		ready: (panel: PanelKind): void => ipcRenderer.send("popouts:ready", panel),
		/** The panel has left its window: close it. */
		done: (panel: PanelKind): void => ipcRenderer.send("popouts:done", panel),
		/** Brings the panel's window to the front, or the main window for null. */
		focus: (panel: PanelKind | null): void => ipcRenderer.send("popouts:focus", panel),
		/** The user closed a panel's window: bring the panel back, then call done. */
		onClosing: (handler: (panel: PanelKind) => void) => on("popouts:closing", handler),
	},
	browser: {
		/** A tab with this id (lowercase letters, digits, dashes) showing the URL, or a search for the text. */
		create: (tabId: string, url: string): void => ipcRenderer.send("browser:create", tabId, url),
		navigate: (tabId: string, input: string): void => ipcRenderer.send("browser:navigate", tabId, input),
		action: (tabId: string, action: BrowserAction): void => ipcRenderer.send("browser:action", tabId, action),
		/** Where the panel's page area is, in window pixels; null hides the tab. */
		bounds: (tabId: string, rect: Rect | null): void => ipcRenderer.send("browser:bounds", tabId, rect),
		find: (tabId: string, text: string, forward: boolean): void => ipcRenderer.send("browser:find", tabId, text, forward),
		stopFind: (tabId: string): void => ipcRenderer.send("browser:stop-find", tabId),
		zoom: (tabId: string, delta: -1 | 0 | 1): void => ipcRenderer.send("browser:zoom", tabId, delta),
		answerPermission: (requestId: string, allow: boolean): void => ipcRenderer.send("browser:permission", requestId, allow),
		/** Save or Cancel on a download question. */
		answerDownload: (id: string, save: boolean): void => ipcRenderer.send("browser:download-answer", id, save),
		close: (tabId: string): void => ipcRenderer.send("browser:close", tabId),
		/** The tab's current page in the system browser. */
		openExternal: (tabId: string): void => ipcRenderer.send("browser:open-external", tabId),
		/** Cookies, storage, cache and logins of the browser panel's session (not the app's). */
		clearData: (): Promise<{ ok: true } | { ok: false; message: string }> => ipcRenderer.invoke("browser:clear-data"),
		onState: (handler: (state: BrowserTabState) => void) => on("browser:state", handler),
		onFound: (handler: (found: BrowserFound) => void) => on("browser:found", handler),
		onPermission: (handler: (request: BrowserPermissionRequest) => void) => on("browser:permission", handler),
		/** A permission question answered, timed out, or its tab closed. */
		onPermissionDone: (handler: (done: { readonly requestId: string }) => void) => on("browser:permission-done", handler),
		onDownload: (handler: (download: BrowserDownload) => void) => on("browser:download", handler),
		/** A page wants to save a file: nothing is saved until Save is clicked. */
		onDownloadAsk: (handler: (ask: BrowserDownloadAsk) => void) => on("browser:download-ask", handler),
		/** A download question answered, timed out, or its tab closed. */
		onDownloadAsked: (handler: (done: { readonly id: string }) => void) => on("browser:download-asked", handler),
		/** A page opened a popup or target=_blank link. */
		onOpenTab: (handler: (request: { readonly url: string }) => void) => on("browser:open-tab", handler),
		/** A link clicked in the app (chat, notes) to show in the browser panel. */
		onOpenRequest: (handler: (request: { readonly url: string }) => void) => on("browser:open-request", handler),
		/** A tab the main process would not open; drop it from the strip. */
		onRefused: (handler: (refused: BrowserRefused) => void) => on("browser:refused", handler),
		onShortcut: (handler: (shortcut: BrowserShortcut) => void) => on("browser:shortcut", handler),
		/** An app shortcut pressed while a page had the focus. */
		onKey: (handler: (key: BrowserForwardedKey) => void) => on("browser:key", handler),
	},
	feed: {
		list: (): Promise<FeedItem[]> => ipcRenderer.invoke("feed:list"),
		/** A link or a file path; the main process decides what it is. */
		add: (source: string, kind: FeedKind, note: string): Promise<FeedItem | { readonly error: string }> =>
			ipcRenderer.invoke("feed:add", source, kind, note),
		retry: (id: string): Promise<void> => ipcRenderer.invoke("feed:retry", id),
		cancel: (id: string): Promise<void> => ipcRenderer.invoke("feed:cancel", id),
		remove: (id: string): Promise<void> => ipcRenderer.invoke("feed:remove", id),
		/** SKILL.md, every file and a digest of the draft, for the confirm dialog; or why it cannot be installed. */
		previewSkill: (name: string): Promise<DraftPreview> => ipcRenderer.invoke("feed:preview-skill", name),
		/** Copies thinking/skill-drafts/<name> into .claude/skills/<name> if it still matches the reviewed digest; never overwrites. */
		installSkill: (name: string, digest: string): Promise<SkillResult> => ipcRenderer.invoke("feed:install-skill", name, digest),
		discardSkill: (name: string): Promise<SkillResult> => ipcRenderer.invoke("feed:discard-skill", name),
		/** Names of drafts in thinking/skill-drafts still waiting for review, including ones phone or server jobs wrote. */
		pendingSkills: (): Promise<readonly string[]> => ipcRenderer.invoke("feed:pending-skills"),
		/** Whether a Groq key is saved; the key itself never comes back. */
		hasGroq: (): Promise<boolean> => ipcRenderer.invoke("feed:has-groq"),
		setGroq: (key: string): Promise<{ ok: true } | { ok: false; message: string }> => ipcRenderer.invoke("feed:set-groq", key),
		/** Whether a Gemini (AI Studio) key is saved; the key itself never comes back. */
		hasGemini: (): Promise<boolean> => ipcRenderer.invoke("feed:has-gemini"),
		setGemini: (key: string): Promise<{ ok: true } | { ok: false; message: string }> => ipcRenderer.invoke("feed:set-gemini", key),
		/** The saved engine and model choice. */
		prefs: (): Promise<FeedPrefs> => ipcRenderer.invoke("feed:prefs"),
		setPrefs: (prefs: FeedPrefs): Promise<FeedPrefs> => ipcRenderer.invoke("feed:set-prefs", prefs),
		/** The engine in use, its model, which keys exist (as booleans) and the last quota error. */
		engineStatus: (): Promise<EngineStatus> => ipcRenderer.invoke("feed:engine-status"),
		/** The engine's models, fetched in the main process from its list endpoint. */
		models: (engine: EngineId): Promise<ModelChoices> => ipcRenderer.invoke("feed:models", engine),
		/** Source notes in the vault that a feed job wrote (frontmatter only). */
		history: (): Promise<VaultSource[]> => ipcRenderer.invoke("feed:history"),
		onChange: (handler: (items: FeedItem[]) => void) => on("feed:changed", handler),
	},
	phone: {
		/** Sends the saved Gemini and Groq keys to the phone server over SSH; the keys never reach the window. */
		sendKeys: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke("phone:send-keys"),
		/** Phone mirror: whether it is on, set up, and connected. */
		mirrorStatus: (): Promise<MirrorStatus> => ipcRenderer.invoke("mirror:status"),
		/** Makes a new token for this PC and puts it on the phone server over SSH; the token never reaches the window. */
		setupMirror: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke("mirror:setup"),
		/** Manual setup (no SSH host): this PC's token, made now if there is none, and the lines that put it on the server. */
		mirrorToken: (): Promise<MirrorToken> => ipcRenderer.invoke("mirror:token"),
		onMirrorState: (handler: (state: MirrorState) => void) => on("mirror:state", handler),
	},
	agents: {
		agyStatus: (): Promise<{ available: boolean; models: { id: string; label: string }[] }> =>
			ipcRenderer.invoke("agents:agy-status"),
		/** Whether Codex can run: installed, a supported version, logged in; and the account's models. */
		/** The Claude models the installed Claude Code offers, labelled by it ("Opus 5.6"). */
		claudeModels: (): Promise<readonly { id: string; label: string; agent: "claude" }[]> => ipcRenderer.invoke("agents:claude-models"),
		codexStatus: (): Promise<{ available: boolean; reason?: "codex-not-found" | "codex-logged-out" | "codex-unsupported"; version?: string; models: { id: string; label: string }[] }> =>
			ipcRenderer.invoke("agents:codex-status"),
		/** Claude's plan limits from an open Claude chat; null when none can say. */
		usage: (): Promise<ClaudeUsage | null> => ipcRenderer.invoke("usage:get"),
		/** Antigravity's plan limits from `agy -p "/usage" --output-format json`; null when unavailable. */
		agyUsage: (): Promise<AgyUsage | null> => ipcRenderer.invoke("usage:agy-get"),
		codexUsage: (): Promise<import("../shared/usage.ts").CodexUsage | null> => ipcRenderer.invoke("usage:codex-get"),
		setupStatus: (): Promise<ProviderState[]> => ipcRenderer.invoke("agents:setup-status"),
		/** Settings → Connections. Keys are sent to be saved, never read back: only which are set. */
		connections: (): Promise<ConnectionsState> => ipcRenderer.invoke("connections:list"),
		saveConnection: (connection: unknown, secrets: Record<string, string>): Promise<{ ok: boolean; error?: string; state: ConnectionsState }> =>
			ipcRenderer.invoke("connections:save", connection, secrets),
		removeConnection: (id: string): Promise<ConnectionsState> => ipcRenderer.invoke("connections:remove", id),
		testConnection: (id: string): Promise<{ text: string; failed: boolean }> => ipcRenderer.invoke("connections:test", id),
		signInConnection: (id: string): Promise<{ text: string; failed: boolean; state: ConnectionsState }> => ipcRenderer.invoke("connections:sign-in", id),
		installConnection: (id: string): Promise<{ text: string; failed: boolean; state: ConnectionsState }> => ipcRenderer.invoke("connections:install", id),
		searchRegistry: (query: string): Promise<RegistryResult> => ipcRenderer.invoke("connections:registry", query),
		/** Settings → Local & API models. A key is sent to be saved, never read back. */
		providers: (): Promise<ProvidersState> => ipcRenderer.invoke("providers:list"),
		saveProvider: (provider: unknown, key?: string): Promise<{ ok: boolean; error?: string; state: ProvidersState }> => ipcRenderer.invoke("providers:save", provider, key),
		removeProvider: (id: string): Promise<ProvidersState> => ipcRenderer.invoke("providers:remove", id),
		testProvider: (id: string): Promise<ProviderTest> => ipcRenderer.invoke("providers:test", id),
		login: (id: ProviderId): Promise<LoginResult> => ipcRenderer.invoke("agents:setup-login", id),
		install: (id: ProviderId): Promise<InstallResult> => ipcRenderer.invoke("agents:setup-install", id),
		openExternal: (url: string): Promise<void> => ipcRenderer.invoke("agents:open-external", url),
		extrasStatus: (): Promise<ExtrasStatus> => ipcRenderer.invoke("agents:extras-status"),
		installEcc: (): Promise<InstallResult> => ipcRenderer.invoke("agents:install-ecc"),
		installFeedTools: (): Promise<InstallResult> => ipcRenderer.invoke("agents:install-feed-tools"),
	},
	github: {
		/** Installed, version, signed in as whom (host + login). The token never comes over. Cached ~1 min unless forced. */
		status: (force = false): Promise<GhStatus> => ipcRenderer.invoke("github:status", force),
		install: (): Promise<InstallResult> => ipcRenderer.invoke("github:install"),
	},
	sessions: {
		list: (workspaceId: string): Promise<SessionSummary[]> => ipcRenderer.invoke("sessions:list", workspaceId),
		search: (workspaceId: string, query: string, allWorkspaces = false): Promise<SessionSearchHit[]> =>
			ipcRenderer.invoke("sessions:search", workspaceId, query, allWorkspaces),
		transcript: (workspaceId: string, sessionId: string, agent?: AgentKind): Promise<HistoryItem[]> =>
			ipcRenderer.invoke("sessions:transcript", workspaceId, sessionId, agent),
		/** The transcript file itself, for a chat with another AI to pick up from; null when not found. */
		transcriptFile: (workspaceId: string, sessionId: string, agent: string): Promise<string | null> =>
			ipcRenderer.invoke("sessions:transcript-file", workspaceId, sessionId, agent),
		/** Moves the session to the Recycle Bin (the Trash off Windows). */
		remove: (workspaceId: string, sessionId: string, agent?: SessionSummary["agent"]): Promise<SessionDeleteResult> =>
			ipcRenderer.invoke("sessions:delete", workspaceId, sessionId, agent),
	},
	skills: {
		list: (workspaceId?: string): Promise<SkillsOverview> => ipcRenderer.invoke("skills:list", workspaceId),
		read: (scope: SkillScope, name: string, workspaceId?: string): Promise<SkillDetail> =>
			ipcRenderer.invoke("skills:read", scope, name, workspaceId),
		createDraft: (
			input: {
				readonly name: string;
				readonly description: string;
				readonly body: string;
				readonly overwrite?: boolean;
				readonly preferVaultDrafts?: boolean;
			},
			workspaceId?: string,
		): Promise<{ readonly ok: true; readonly name: string; readonly digest: string; readonly skillMd: string } | { readonly ok: false; readonly reason: string }> =>
			ipcRenderer.invoke("skills:create-draft", input, workspaceId),
		previewDraft: (name: string, workspaceId?: string): Promise<DraftPreview & { readonly source?: "vault" | "local" }> =>
			ipcRenderer.invoke("skills:preview-draft", name, workspaceId),
		installDraft: (
			request: {
				readonly name: string;
				readonly digest: string;
				readonly scope?: SkillScope;
				readonly targets?: readonly SkillTarget[];
			},
			workspaceId?: string,
		): Promise<SkillResult> => ipcRenderer.invoke("skills:install-draft", request, workspaceId),
		discardDraft: (name: string, workspaceId?: string): Promise<SkillResult> =>
			ipcRenderer.invoke("skills:discard-draft", name, workspaceId),
		sync: (scope: SkillScope, name: string, workspaceId?: string): Promise<SkillResult> =>
			ipcRenderer.invoke("skills:sync", scope, name, workspaceId),
		save: (
			request: {
				readonly scope: SkillScope;
				readonly name: string;
				readonly description: string;
				readonly body: string;
				readonly targets?: readonly SkillTarget[];
				readonly overwrite?: boolean;
			},
			workspaceId?: string,
		): Promise<SkillResult> => ipcRenderer.invoke("skills:save", request, workspaceId),
		remove: (scope: SkillScope, name: string, workspaceId?: string): Promise<SkillResult> =>
			ipcRenderer.invoke("skills:remove", scope, name, workspaceId),
	},
	doctor: {
		run: (fix = false): Promise<DoctorReport> => ipcRenderer.invoke("doctor:run", fix),
	},
	updates: {
		status: (): Promise<UpdateStatus> => ipcRenderer.invoke("update:status"),
		/** Restart into the downloaded version. Only offered once it is ready. */
		install: (): void => ipcRenderer.send("update:install"),
		/** Check GitHub right away instead of waiting for the next scheduled check. */
		check: (): void => ipcRenderer.send("update:check"),
		/** Whether a token is saved; the token itself never comes back. */
		hasToken: (): Promise<boolean> => ipcRenderer.invoke("update:has-token"),
		/** Checked against GitHub, then stored encrypted; updates restart with it. */
		setToken: (token: string): Promise<{ ok: true } | { ok: false; message: string }> => ipcRenderer.invoke("update:set-token", token),
		clearToken: (): Promise<void> => ipcRenderer.invoke("update:clear-token"),
		onStatus: (handler: (status: UpdateStatus) => void) => on("update:status", handler),
	},
} as const;

export type TeezApi = typeof teez;

contextBridge.exposeInMainWorld("teez", teez);
