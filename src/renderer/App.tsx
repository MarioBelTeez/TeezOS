import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { claudeUsageOf } from "./state/usage-event.ts";
import { MotionConfig } from "framer-motion";
import type { TeezApi, ClaudeStatus } from "../preload/index.ts";
import { activeWorkspaceIdOf, useSettings } from "./state/settings.ts";
import { useUi } from "./state/ui.ts";
import { useTree } from "./state/tree.ts";
import { useChats } from "./state/chats.ts";
import { useEditor } from "./state/editor.ts";
import { useAgents } from "./state/agents.ts";
import { useBrain } from "./state/brain.ts";
import { startUsagePolling, useUsage, usageMayHaveChanged } from "./state/usage.ts";
import { sampleUsage } from "./state/usage-sample.ts";
import { treeWants, useAgentTree } from "./state/agent-tree.ts";
import { effortInUse } from "../shared/effort.ts";
import { useAgentLeads } from "./state/agent-leads.ts";
import { useAgentAsks } from "./state/agent-asks.ts";
import { sampleAgentTree, sampleLeads } from "./agents/sample.ts";
import { TitleBar } from "./shell/TitleBar.tsx";
import { ActivityBar } from "./shell/ActivityBar.tsx";
import { toggleHelper } from "./helper/actions.ts";
import { useHelper } from "./helper/helper.ts";
import { StatusBar } from "./shell/StatusBar.tsx";
import { ContextMenu, Toasts } from "./shell/Overlays.tsx";
import { Palette } from "./shell/Palette.tsx";
import { closeActiveTab, saveActive, togglePreviewActive } from "./shell/commands.ts";
import { installSideNav } from "./shell/side-nav.ts";
import { installVoice } from "./voice/controller.ts";
import { KokoroIntro } from "./voice/KokoroIntro.tsx";
import { installUniversalMenu } from "./shell/install-universal-menu.ts";
import { cycleDesk, newDesk, openWorkspace, revealPanel, showView, switchDesk, togglePanel } from "./shell/dock-actions.ts";
import { Desk } from "./shell/Desk.tsx";
import { PanelHosts } from "./shell/PanelHosts.tsx";
import { eachWindow, isTextBox } from "./shell/windows.ts";
import { VIEW_IDS, VIEW_MODULE } from "../shared/views.ts";
import { appKey, platform } from "./platform.ts";
import { altDigit } from "../shared/platform.ts";

const SettingsView = lazy(() => import("./views/SettingsView.tsx").then((m) => ({ default: m.SettingsView })));
const OnboardingModal = lazy(() => import("./onboarding/OnboardingModal.tsx").then((m) => ({ default: m.OnboardingModal })));
const WhatsNew = lazy(() => import("./shell/WhatsNew.tsx").then((m) => ({ default: m.WhatsNew })));
const HelperDrawer = lazy(() => import("./helper/HelperDrawer.tsx").then((m) => ({ default: m.HelperDrawer })));

function HelperDrawerHost(): React.JSX.Element | null {
	const open = useHelper((s) => s.open);
	const [mounted, setMounted] = useState(open);
	useEffect(() => {
		if (open && !mounted) setMounted(true);
	}, [open, mounted]);
	if (!mounted) return null;
	return (
		<Suspense fallback={null}>
			<HelperDrawer />
		</Suspense>
	);
}
import { isModuleEnabled } from "../shared/modules.ts";
import { isSettingsPage } from "./views/settings/nav.ts";
import { wireBrowser } from "./browser/open.ts";
import { applyTheme } from "./theme.ts";

declare global {
	interface Window {
		readonly teez: TeezApi;
		/** Dev builds only: the window capture (src/main/dev-capture.ts) shows a view before photographing it. */
		__teezShowView?: (view: string) => void;
	}
}

if (import.meta.env.DEV) {
	window.__teezShowView = (view) => {
		const ui = useUi.getState();
		// The capture sends no message, so no Claude session reports limits: show sample rails instead.
		if (useUsage.getState().usage === null) useUsage.setState({ usage: sampleUsage(Date.now()) });
		if (view === "onboarding") {
			ui.setView("desk");
			ui.setDialog("onboarding");
			return;
		}
		if (view === "settings") {
			ui.setView("settings");
			return;
		}
		if (view.startsWith("settings:")) {
			const page = view.slice("settings:".length);
			if (isSettingsPage(page)) ui.openSettings(page);
			return;
		}
		// The chat panel brought to the front, where the usage rails sit beside the composer.
		// A Claude chat in front, so the rails show at full strength rather than dimmed for Gemini.
		if (view === "chat") {
			ui.setView("desk");
			revealPanel("chat");
			const workspaceId = activeWorkspaceIdOf(useSettings.getState().settings);
			const chats = useChats.getState();
			const current = workspaceId ? chats.chats[chats.activeByWorkspace[workspaceId] ?? ""] : undefined;
			if (workspaceId && current?.agent !== "claude") void chats.openChat(workspaceId, { agent: "claude" });
			return;
		}
		if (view === "brain:graph") {
			ui.setView("desk");
			showView("brain");
			// After the view has opened its first note (which puts it in note mode).
			setTimeout(() => useBrain.getState().setMode("graph"), 600);
			return;
		}
		// The Agents view as its live map. Only the capture's copied settings change.
		if (view === "agents:map") {
			useSettings.getState().setModules({ agents: { layout: "map" } });
			window.__teezShowView?.("agents");
			return;
		}
		// The live map acting out a made-up team, with controls (src/renderer/agents/demo). Never in a packaged build.
		if (view === "agents:demo") {
			window.__teezShowView?.("agents:map");
			void import("./agents/demo/open.tsx").then((m) => m.openAgentsDemo());
			return;
		}
		if (!(VIEW_IDS as readonly string[]).includes(view)) return;
		ui.setView("desk");
		// The capture shows a populated Agents view rather than the empty state.
		if (view === "agents" && useAgentTree.getState().tree.order.length === 0) {
			useAgentTree.setState({ tree: sampleAgentTree(Date.now()) });
			useAgentLeads.setState({ leadOf: sampleLeads });
		}
		showView(view as (typeof VIEW_IDS)[number]);
	};
}

/**
 * The window: title bar with the desks, activity bar, the desk (every panel
 * lives there; Settings opens over it) and a status line. Main-process events
 * are wired once here and fanned out into the stores.
 */
export function App(): React.JSX.Element {
	const bridge: TeezApi | undefined = window.teez;

	// Without the preload there is no way to reach the main process, and every
	// component below would throw on first render — which showed up as a window
	// painted in nothing but the background colour. Say what happened instead.
	if (!bridge) return <BridgeMissing />;
	// "user": transforms stop for anyone who asked their system for reduced motion.
	return (
		<MotionConfig reducedMotion="user">
			<Shell />
		</MotionConfig>
	);
}

function Shell(): React.JSX.Element {
	const view = useUi((s) => s.view);
	const dialog = useUi((s) => s.dialog);
	const onboardingCompleted = useSettings((s) => s.settings?.onboardingCompleted);
	const theme = useSettings((s) => s.settings?.layout.theme);
	const [claude, setClaude] = useState<ClaudeStatus | null>(null);
	const loaded = useSettings((s) => s.settings !== null);

	// The desk is drawn two frames after the settings are there: the startup animation may give way.
	useEffect(() => {
		if (!loaded) return;
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => window.teez.startup.appReady());
		});
		return () => cancelAnimationFrame(frame);
	}, [loaded]);

	// Before settings load the index.css defaults (BelTeez Crimson) show, which is also the default theme.
	useEffect(() => {
		if (theme) applyTheme(theme);
	}, [theme]);

	useEffect(() => {
		if (onboardingCompleted === false && useUi.getState().dialog === null) {
			useUi.getState().setDialog("onboarding");
		}
	}, [onboardingCompleted]);

	// After an update: what changed, once. Not over the welcome tour of a fresh install.
	const whatsNewChecked = useRef(false);
	useEffect(() => {
		if (onboardingCompleted === undefined || whatsNewChecked.current) return;
		whatsNewChecked.current = true;
		void import("./shell/WhatsNew.tsx")
			.then((m) => m.checkWhatsNewOnStart(onboardingCompleted))
			.catch(() => undefined);
	}, [onboardingCompleted]);

	useEffect(() => {
		void useSettings.getState().load();
		void useAgents.getState().load();
		void window.teez.chat.claudeStatus().then(setClaude);
		const stopUsage = startUsagePolling();

		const offEvent = window.teez.chat.onEvent((envelope) => {
			const event = envelope.event;
			// Only a Claude chat's limits are Claude's plan usage (Codex reports its own).
			const usage = claudeUsageOf(event, useChats.getState().chats[envelope.chatId]?.agent);
			if (usage) useAgents.getState().setUsage(usage);
			// A Claude or Antigravity turn spends from the plan limits; a session starting is the first that can report them.
			const chatAgent = useChats.getState().chats[envelope.chatId]?.agent;
			if ((event.kind === "turn-end" || event.kind === "session-ready") && (chatAgent === "claude" || chatAgent === "agy")) {
				usageMayHaveChanged();
			}
			useChats.getState().handleEvent(envelope);
			// The Agents view: only events that can change its tree (never a delta of a chat already running).
			if (treeWants(envelope.chatId, event)) {
				const chat = useChats.getState().chats[envelope.chatId];
				// Closed chats are dropped by the chats store; their late events are dropped here too.
				if (chat) {
					useAgentTree.getState().apply(
						{ chatId: chat.chatId, title: chat.byLead ? `TeezAI › ${chat.title}` : chat.title, agent: chat.agent, model: chat.model || chat.sessionModel || (chat.agent === "claude" ? "opus" : ""), effort: effortInUse(chat) },
						event,
					);
				}
			}
		});
		// A chat closed mid-turn sends nothing more: end what it was running. Closing changes the tab order,
		// which streaming does not, so this does no work per token. A worker's chat opening does too.
		const offChats = useChats.subscribe((state, previous) => {
			if (state.orderByWorkspace !== previous.orderByWorkspace) {
				useAgentLeads.getState().update(state.chats);
				for (const chatId of Object.keys(previous.chats)) {
					if (!state.chats[chatId]) useAgentTree.getState().endChat(chatId);
				}
			}
			// Show newly started turns and spawned workers on the Live Map & Tree immediately, even while thinking.
			if (state.chats !== previous.chats) {
				for (const [chatId, chat] of Object.entries(state.chats)) {
					if (chat === previous.chats[chatId]) continue;
					if (chat.running && !previous.chats[chatId]?.running) {
						if (chat.leadChatId) useAgentLeads.getState().update(state.chats);
						useAgentTree.getState().startTurn({
							chatId: chat.chatId,
							title: chat.byLead ? `TeezAI › ${chat.title}` : chat.title,
							agent: chat.agent,
							model: chat.model || chat.sessionModel || (chat.agent === "claude" ? "opus" : ""),
							effort: effortInUse(chat),
						});
					}
				}
			}
		});
		// Which chats wait for the user. Runs per token, and then only compares references (agent-asks.ts).
		const offAsks = useChats.subscribe((state, previous) => useAgentAsks.getState().update(state.chats, previous.chats));
		const offApproval = window.teez.chat.onApproval((envelope) => useChats.getState().handleApproval(envelope));
		const offRemote = window.teez.chat.onRemote((remote) => useChats.getState().handleRemote(remote));
		const offSpawned = window.teez.chat.onSpawned((spawned) => useChats.getState().handleSpawned(spawned));
		const offClosed = window.teez.chat.onClosed((chatId) => useChats.getState().handleClosed(chatId));
		// The chat in front (the active desk's active tab), so the TeezAI Helper can read it with `teezos chat`.
		let focused: string | null | undefined;
		const reportFocus = (): void => {
			const workspaceId = activeWorkspaceIdOf(useSettings.getState().settings);
			const id = workspaceId ? (useChats.getState().activeByWorkspace[workspaceId] ?? null) : null;
			if (id === focused) return;
			focused = id;
			window.teez.chat.focus(id);
		};
		const offFocusChats = useChats.subscribe(reportFocus);
		const offSaveTabs = useChats.subscribe((state) => state.saveTabs());
		const offFocusSettings = useSettings.subscribe(reportFocus);
		const offPause = window.teez.chat.onPause((change) => useChats.getState().handlePause(change));
		const offFs = window.teez.files.onChange((change) => {
			useTree.getState().refresh(change.workspaceId, change.dirs);
			if (change.git) void useTree.getState().refreshGit(change.workspaceId);
			void useEditor.getState().reloadChanged(change.workspaceId, change.dirs);
			// A change in the vault (an agent writing a note, a git pull) refreshes Brain.
			const settings = useSettings.getState().settings;
			const workspace = settings?.workspaces.find((w) => w.id === change.workspaceId);
			const isVault = !!workspace && !!settings?.vaultPath && workspace.path.toLowerCase() === settings.vaultPath.toLowerCase();
			if (isVault && change.dirs.length > 0 && useBrain.getState().index) void useBrain.getState().refresh();
		});
		// A click on a chat notification shows that chat in its workspace, pinned to the newest reply.
		const offFocus = window.teez.chat.onFocus(({ chatId, workspaceId }) => {
			openWorkspace(workspaceId);
			useChats.getState().activate(workspaceId, chatId);
			revealPanel("chat");
			useUi.getState().requestChatScrollToBottom(chatId);
		});
		// A click on a server notification opens the Server view.
		const offServer = window.teez.server.onOpen(() => revealPanel("server"));
		// A click on a "run finished" notification opens that run.
		const offRun = window.teez.automations.onOpenRun((runId) => {
			useUi.getState().setPendingRun(runId);
			revealPanel("automations");
		});
		// The built-in browser's pages report in here, whether or not its panel is open.
		const offBrowser = wireBrowser();
		return () => {
			stopUsage();
			offEvent();
			offChats();
			offAsks();
			offApproval();
			offRemote();
			offSpawned();
			offClosed();
			offFocusChats();
			offSaveTabs();
			offFocusSettings();
			offPause();
			offFs();
			offRun();
			offFocus();
			offServer();
			offBrowser();
		};
	}, []);

	useEffect(() => installSideNav(), []);
	useEffect(() => installUniversalMenu(), []);
	useEffect(() => installVoice(), []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent): void => {
			const ctrl = appKey(event);
			const key = event.key.toLowerCase();
			const ui = useUi.getState();
			if (ctrl && !event.shiftKey && key === "p") {
				event.preventDefault();
				ui.openPalette("files");
			} else if (ctrl && (key === "k" || (event.shiftKey && key === "p"))) {
				event.preventDefault();
				ui.openPalette("commands");
			} else if (ctrl && key === "`") {
				event.preventDefault();
				togglePanel("terminal");
			} else if (ctrl && !event.shiftKey && key === "b") {
				event.preventDefault();
				togglePanel("explorer");
			} else if (ctrl && event.shiftKey && key === "a") {
				event.preventDefault();
				toggleHelper();
			} else if (ctrl && !event.shiftKey && key === "j") {
				event.preventDefault();
				togglePanel("chat");
			} else if (ctrl && !event.shiftKey && key === "s") {
				event.preventDefault();
				void saveActive();
			} else if (ctrl && event.shiftKey && key === "v" && ui.view === "desk") {
				// Only from the editor or the page itself: in the chat it stays a paste.
				const focus = (event.view ?? window).document.activeElement;
				const typing = isTextBox(focus) && !focus.closest(".monaco-editor");
				if (!typing && togglePreviewActive()) event.preventDefault();
			} else if (ctrl && !event.shiftKey && key === "w") {
				event.preventDefault();
				closeActiveTab();
			} else if (ctrl && event.shiftKey && key === "f") {
				event.preventDefault();
				revealPanel("search");
			} else if (ctrl && key === ",") {
				event.preventDefault();
				ui.setView(ui.view === "settings" ? "desk" : "settings");
			} else if (key === "escape" && ui.view === "settings" && !event.defaultPrevented) {
				// An input in Settings that handled Escape (cancelling a rename) keeps Settings open.
				ui.setView("desk");
			} else if (ctrl && ["1", "2", "3", "4", "5", "6", "7", "8"].includes(key)) {
				event.preventDefault();
				// A view whose module is turned off is not shown (revealPanel refuses its panel too).
				const target = VIEW_IDS[Number(key) - 1] ?? "code";
				const modules = useSettings.getState().settings?.modules;
				if (!modules || isModuleEnabled(modules, VIEW_MODULE[target])) showView(target);
			} else if (ctrl && !event.shiftKey && key === "t") {
				event.preventDefault();
				newDesk();
			} else if (ctrl && key === "tab") {
				event.preventDefault();
				cycleDesk(event.shiftKey ? -1 : 1);
			} else {
				const digit = altDigit({ key: event.key, code: event.code, alt: event.altKey }, platform);
				if (!digit) return;
				const desks = useSettings.getState().settings?.layout.desks;
				const target = desks?.[Number(digit) - 1];
				if (target) {
					event.preventDefault();
					switchDesk(target.id);
				}
			}
		};
		const toggleTerminal = (): void => togglePanel("terminal");
		// The shortcuts work in a panel's own window too.
		const offKeys = eachWindow((win) => {
			win.addEventListener("keydown", onKey);
			return () => win.removeEventListener("keydown", onKey);
		});
		window.addEventListener("teez:toggle-terminal", toggleTerminal);
		return () => {
			offKeys();
			window.removeEventListener("teez:toggle-terminal", toggleTerminal);
		};
	}, []);


	return (
		<div className="flex h-full flex-col text-text">
			<TitleBar />
			{claude && !claude.ok ? (
				<div className="border-b border-red/40 bg-red/10 px-4 py-1.5 font-mono text-[11px]">
					Claude Code was not found: {claude.reason}
				</div>
			) : null}
			<div className="flex min-h-0 flex-1">
				<ActivityBar />
				<main className="relative flex min-h-0 min-w-0 flex-1">
					<Desk />
					<PanelHosts />
					{view === "settings" ? (
						<div className="absolute inset-0 z-20 flex bg-bg">
							<Suspense fallback={<div className="flex flex-1 bg-bg" />}>
								<SettingsView />
							</Suspense>
						</div>
					) : null}
					<HelperDrawerHost />
				</main>
			</div>
			<StatusBar />
			<Palette />
			<ContextMenu />
			<Toasts />
			<KokoroIntro />
			{dialog === "onboarding" ? (
				<Suspense fallback={null}>
					<OnboardingModal onClose={() => useUi.getState().setDialog(null)} />
				</Suspense>
			) : null}
			{dialog === "whats-new" ? (
				<Suspense fallback={null}>
					<WhatsNew onClose={() => useUi.getState().setDialog(null)} />
				</Suspense>
			) : null}
		</div>
	);
}

function BridgeMissing(): React.JSX.Element {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-8 text-center">
			<p className="font-display text-2xl tracking-wider text-red">PRELOAD DID NOT LOAD</p>
			<p className="max-w-md font-mono text-xs leading-relaxed text-muted">
				The window has no bridge to the main process, so nothing can run. This is a build problem: the
				preload must be CommonJS at <span className="text-[#f5f0f2]">out/preload/index.cjs</span>, and
				the main process must point at that file.
			</p>
		</div>
	);
}
