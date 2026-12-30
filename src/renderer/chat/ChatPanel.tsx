import { useAgentTree } from "../state/agent-tree.ts";
import { useShallow } from "zustand/react/shallow";
import { chatRootId } from "../agents/tree.ts";
import { modelLabelOf } from "../../shared/models.ts";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { GitBranch, Pause } from "lucide-react";
import type { Workspace } from "../../main/settings/store.ts";
import { useChats, type Chat } from "../state/chats.ts";
import { useSettings } from "../state/settings.ts";
import { useEditor } from "../state/editor.ts";
import { usePanelWindow } from "../shell/panel-window.ts";
import { useUi } from "../state/ui.ts";
import { withoutDuplicateQuestions, type PauseView } from "./reduce.ts";
import { CardView, type CardActions } from "./Cards.tsx";
import { useTerminals } from "../terminal/TerminalDock.tsx";
import { revealPanel } from "../shell/dock-actions.ts";
import { AGENT_STYLE, agentName } from "./agent-options.ts";
import { SCROLL_KEYS, isReaderScroll, stickAfterChatChange, stickAfterScroll } from "./scroll.ts";
import { ChatTabs } from "./ChatTabs.tsx";
import { Composer, type QuickPrompt } from "./Composer.tsx";
import { textSizeForKey } from "./text-size.ts";
import { appKey } from "../platform.ts";

/**
 * The chats of the active workspace: a tab per open chat, the conversation,
 * and the composer with the model and mode under the text box. The text
 * scale is one attribute on the root (see `--chat-*` in index.css).
 */

export function ChatPanel({
	workspace,
	quickPrompts = [],
}: {
	readonly workspace: Workspace;
	readonly quickPrompts?: readonly QuickPrompt[];
}): React.JSX.Element {
	const chatId = useChats((s) => s.activeByWorkspace[workspace.id]);
	const chat = useChats((s) => (chatId ? s.chats[chatId] : undefined));
	const ensureChat = useChats((s) => s.ensureChat);
	const textSize = useSettings((s) => s.settings?.modules.chat.textSize ?? "m");

	useEffect(() => {
		void ensureChat(workspace.id);
	}, [workspace.id, chatId, ensureChat]);

	useEffect(() => {
		if (chat?.unread) void useChats.getState().loadHistory(chat.chatId);
	}, [chat?.unread, chat?.chatId]);

	// Ctrl+= / Ctrl+- / Ctrl+0 resize the chat's text while focus is in the
	// panel; the panel takes focus on click (tabIndex -1) so reading counts.
	const onKeyDown = (event: React.KeyboardEvent): void => {
		if (!appKey(event) || event.altKey) return;
		const next = textSizeForKey(textSize, event.key);
		if (next === null) return;
		// Also keeps Electron's own zoom from scaling the whole window.
		event.preventDefault();
		if (next !== textSize) useSettings.getState().setModules({ chat: { textSize: next } });
	};

	return (
		<section data-chat-size={textSize} tabIndex={-1} onKeyDown={onKeyDown} className="flex h-full min-w-0 flex-col outline-none">
			<ChatTabs workspace={workspace} activeChatId={chatId ?? null} />
			{chat?.worktree ? <WorktreeStrip branch={chat.worktree.branch} path={chat.worktree.path} /> : null}
			{chat ? <ChatBody chat={chat} workspace={workspace} /> : <div className="flex-1" />}
			{chat?.pause ? <PauseBanner chatId={chat.chatId} pause={chat.pause} /> : null}
			{chat ? <AgentActivity chatId={chat.chatId} /> : null}
			<Composer workspace={workspace} chat={chat ?? null} quickPrompts={quickPrompts} />
		</section>
	);
}

/** This chat edits its own checkout; a click shows it in Source Control. */
function WorktreeStrip({ branch, path }: { readonly branch: string; readonly path: string }): React.JSX.Element {
	const open = (): void => {
		void import("../panels/GitPanel.tsx").then(() => {
			window.dispatchEvent(new CustomEvent("teezos:git-tab", { detail: "worktrees" }));
			revealPanel("git");
		});
	};
	return (
		<button
			type="button"
			onClick={open}
			title={`${path}\nOpen Source Control worktrees`}
			className="flex shrink-0 items-center gap-1.5 border-b border-border bg-inset/20 px-4 py-1 text-left font-mono text-[11px] text-muted hover:text-text"
		>
			<GitBranch size={11} className="shrink-0 text-red/90" />
			<span className="truncate">Isolated git worktree: {branch}</span>
		</button>
	);
}

function AgentActivity({ chatId }: { readonly chatId: string }): React.JSX.Element | null {
	const leadOf = useChats(useShallow(s => {
		const links: Record<string, string> = {};
		for (const chat of Object.values(s.chats)) {
			if (chat.leadChatId) links[chatRootId(chat.chatId)] = chatRootId(chat.leadChatId);
		}
		return links;
	}));
	const root = chatRootId(chatId);
	const count = useAgentTree(({ tree }) => {
		let active = 0;
		for (const id of tree.order) {
			if (id === root || tree.nodes[id]?.status !== "running") continue;
			let parent = tree.nodes[id]?.parentId ?? leadOf[id];
			for (let depth = 0; parent && depth < 64; depth++) {
				if (parent === root) { active++; break; }
				parent = tree.nodes[parent]?.parentId ?? leadOf[parent];
			}
		}
		return active;
	});
	return count ? (
		<div role="status" className="flex items-center gap-2 px-4 py-1 font-mono text-[11px] text-muted">
			<span className="size-1.5 rounded-full bg-[#73c991] motion-safe:animate-pulse" />
			{count} {count === 1 ? "agent" : "agents"} working
		</div>
	) : null;
}

/** The chat is stopped by the plan limit and will carry on by itself; Cancel keeps it stopped. */
function PauseBanner({ chatId, pause }: { readonly chatId: string; readonly pause: PauseView }): React.JSX.Element {
	const cancelPause = useChats((s) => s.cancelPause);
	const at = new Date(pause.resumesAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return (
		<div role="status" className="flex shrink-0 items-center justify-center gap-3 border-t border-amber/40 bg-amber/10 px-4 py-1.5 font-mono text-[length:var(--chat-meta)] text-amber">
			<Pause size={12} />
			<span>
				Paused by the usage limit — {pause.estimated ? "trying again around" : "resumes at"} {at}
			</span>
			<button type="button" onClick={() => cancelPause(chatId)} className="font-condensed font-semibold uppercase tracking-wider text-text underline-offset-2 hover:underline">
				Cancel
			</button>
		</div>
	);
}

export function ChatBody({ chat, workspace }: { readonly chat: Chat; readonly workspace: Workspace }): React.JSX.Element {
	const scroller = useRef<HTMLDivElement>(null);
	const stick = useRef(true);
	const shownChat = useRef<string | null>(null);
	/** When the reader last used the wheel, touch, keys or the pointer on the conversation. */
	const readerInputAt = useRef<number | null>(null);
	const markReaderInput = (): void => {
		readerInputAt.current = Date.now();
	};
	const win = usePanelWindow();
	/** A pointer held down on the conversation (a scrollbar drag can last any time). */
	const pointerHeld = useRef(false);
	/** Where the last scroll event left the conversation, to tell up from down. */
	const lastTop = useRef(0);
	const column = useRef<HTMLDivElement>(null);

	// Scroll keys reach Chromium's last-clicked scroller even when focus is on
	// the page, not this div: listen on the window. Typing in a text box is not
	// scrolling. A held pointer ends wherever the pointer is released.
	useEffect(() => {
		const onKey = (event: KeyboardEvent): void => {
			const target = event.target as HTMLElement | null;
			if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
			if (SCROLL_KEYS.has(event.key)) markReaderInput();
		};
		const release = (): void => {
			pointerHeld.current = false;
		};
		win.addEventListener("keydown", onKey, true);
		win.addEventListener("pointerup", release, true);
		win.addEventListener("pointercancel", release, true);
		return () => {
			win.removeEventListener("keydown", onKey, true);
			win.removeEventListener("pointerup", release, true);
			win.removeEventListener("pointercancel", release, true);
		};
	}, [win]);
	const approve = useChats((s) => s.approve);
	const scrollToBottomReq = useUi((s) => s.chatScrollToBottom);

	// Follow new output only while the reader is at the bottom; scrolling up
	// to read something must not be yanked back down by the next delta.
	// A chat just opened or switched to starts at its newest message: the
	// previous chat's scroll position says nothing about this one. Layout
	// effect, so the first paint is already at the bottom.
	useLayoutEffect(() => {
		const element = scroller.current;
		if (!element) return;
		stick.current = stickAfterChatChange(shownChat.current, chat.chatId, stick.current);
		shownChat.current = chat.chatId;
		if (stick.current) {
			element.scrollTop = element.scrollHeight;
			lastTop.current = element.scrollTop;
		}
	}, [chat.cards, chat.chatId]);

	// Clicking a desktop notification explicitly jumps to the newest reply,
	// even if the same chat was already open or Chromium reset scrollTop while hidden.
	useEffect(() => {
		if (!scrollToBottomReq || scrollToBottomReq.chatId !== chat.chatId) return;
		stick.current = true;
		readerInputAt.current = null;
		pointerHeld.current = false;
		const pin = (): void => {
			const el = scroller.current;
			if (!el) return;
			el.scrollTop = el.scrollHeight;
			lastTop.current = el.scrollTop;
		};
		pin();
		let frame = win.requestAnimationFrame(() => {
			pin();
			frame = win.requestAnimationFrame(pin);
		});
		return () => win.cancelAnimationFrame(frame);
		// Not `win`: moving the chat to another window must keep the reader's place.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [scrollToBottomReq, chat.chatId]);

	// Returning from a minimized/hidden window must keep pinned chats at the bottom.
	useEffect(() => {
		const repinIfStuck = (): void => {
			if (win.document.visibilityState === "hidden" || !stick.current) return;
			win.requestAnimationFrame(() => {
				const el = scroller.current;
				if (!el || !stick.current) return;
				el.scrollTop = el.scrollHeight;
				lastTop.current = el.scrollTop;
			});
		};
		win.document.addEventListener("visibilitychange", repinIfStuck);
		win.addEventListener("focus", repinIfStuck);
		return () => {
			win.document.removeEventListener("visibilitychange", repinIfStuck);
			win.removeEventListener("focus", repinIfStuck);
		};
	}, [win]);

	// Images and long blocks settle after the cards render, and the panel
	// itself can be shown (it had no height while hidden) or resized: keep
	// following the bottom through all of it.
	useEffect(() => {
		const content = column.current;
		const element = scroller.current;
		if (!content || !element) return;
		const observer = new win.ResizeObserver(() => {
			if (stick.current) {
				element.scrollTop = element.scrollHeight;
				lastTop.current = element.scrollTop;
			}
		});
		observer.observe(content);
		observer.observe(element);
		return () => observer.disconnect();
	}, [win]);

	const actions = useMemo<CardActions>(
		() => ({
			onApprove: (requestId, decision, updatedInput) => approve(chat.chatId, requestId, decision, updatedInput),
			onSend: (text) => useChats.getState().send(chat.chatId, text),
			onOpenFile: (path) => {
				const normal = path.replace(/\\/g, "/");
				const root = workspace.path.replace(/\\/g, "/").toLowerCase();
				const relative = normal.toLowerCase().startsWith(`${root}/`) ? normal.slice(root.length + 1) : normal;
				void useEditor.getState().open(workspace.id, relative);
				revealPanel("editor");
			},
			onRetry: () => {
				useChats.getState().retryLast(chat.chatId);
			},
			onSetup: () => useUi.getState().openSettings("chat"),
			...(chat.model.startsWith("api:") ? { loginLabel: "Model settings" } : {}),
			onLogin: () => {
				if (chat.model.startsWith("api:")) {
					useUi.getState().openSettings("models");
					return;
				}
				void (async () => {
					useUi.getState().toast("Opening browser sign-in…", "info");
					const res = await window.teez.agents.login(chat.agent);
					if (res.ok) {
						useUi.getState().toast("Signed in! Send your message again.", "success");
						return;
					}
					useUi.getState().toast(res.error ?? "Browser sign-in failed — opening terminal fallback.", "error");
					revealPanel("terminal");
					void useTerminals.getState().open(workspace.id, chat.agent === "agy" ? "agy" : chat.agent === "codex" ? "codex-login" : "claude-login");
				})();
			},
		}),
		[approve, chat.chatId, chat.agent, chat.model, workspace.id, workspace.path],
	);

	return (
		<div
			ref={scroller}
			data-file-root={workspace.path}
			onWheel={markReaderInput}
			onTouchMove={markReaderInput}
			onPointerDown={() => {
				pointerHeld.current = true;
				markReaderInput();
			}}
			onScroll={(event) => {
				const el = event.currentTarget;
				const movedUp = el.scrollTop < lastTop.current - 1;
				lastTop.current = el.scrollTop;
				stick.current = stickAfterScroll({
					stick: stick.current,
					atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 40,
					byReader: pointerHeld.current || isReaderScroll(readerInputAt.current, Date.now()),
					movedUp,
				});
			}}
			// No scroll anchoring: Chromium's own scroll adjustments are what left chats mid-way.
			style={{ overflowAnchor: "none" }}
			className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
		>
			<div ref={column} className="mx-auto w-full max-w-[var(--chat-column)] space-y-3">
				{chat.cards.length === 0 ? (
					<div className="pt-12 text-center">
						<p
							className={`bg-linear-to-b from-text bg-clip-text font-display text-5xl tracking-wider text-transparent ${
								AGENT_STYLE[chat.agent].heading
							}`}
						>
							{chat.lead ? "TEEZ ORCHESTRATOR" : AGENT_STYLE[chat.agent].title}
						</p>
						<p className="mt-2 font-mono text-[length:var(--chat-meta)] text-muted">
							Runs in <span className="text-text">{workspace.name}</span>
							{chat.lead ? ` on ${agentName(chat.agent)}, and hands parts of the job to your other AIs: each worker opens as its own tab.` : chat.model.startsWith("api:") ? ` on ${modelLabelOf(chat.model, [])}, your own model, with Codex's tools.` : AGENT_STYLE[chat.agent].tagline}
						</p>
						<p className="mt-1 font-mono text-[length:var(--chat-meta)] text-muted/70">Type @ to mention a file · Enter to send</p>
					</div>
				) : null}
				{withoutDuplicateQuestions(chat.cards).map((card) => (
					<CardView key={card.id} card={card} agentName={agentName(chat.agent)} actions={actions} streaming={card.id === chat.streamingId} />
				))}
				{chat.running && !chat.streamingId ? (
					<p className="flex items-center gap-2 font-mono text-[length:var(--chat-meta)] text-muted">
						<span className="pulse-dot h-1.5 w-1.5 rounded-full bg-red-hot shadow-[0_0_8px_var(--color-glow)]" /> working…
					</p>
				) : null}
			</div>
		</div>
	);
}
