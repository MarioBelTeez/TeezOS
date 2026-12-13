import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { PanelRight, Plus, Send, Square, X } from "lucide-react";
import type { AgentKind } from "../../main/agents/registry.ts";
import type { ProviderState } from "../../main/agents/setup.ts";
import { useChats } from "../state/chats.ts";
import { useActiveWorkspace, useSettings } from "../state/settings.ts";
import { useAgents, useModelChoices } from "../state/agents.ts";
import { ChatBody } from "../chat/ChatPanel.tsx";
import { agentName } from "../chat/agent-options.ts";
import { ProviderSetupList } from "../onboarding/ProviderSetupList.tsx";
import { closePanel, revealPanel } from "../shell/dock-actions.ts";
import { STARTERS, clampWidth, pickHelper, useHelper, type HelperPick } from "./helper.ts";
import { TeezIcon } from "./TeezIcon.tsx";

/**
 * The TeezAI Helper: a chat about TeezOS and the Brain. It slides in from
 * the right over whatever is open (drag its edge to size it), or sits on the
 * desk as a panel like any other (the button in its header puts it there;
 * closing the panel's tab brings back the drawer). It does not start
 * workers: that is Teez Orchestrator, set with a chat's role picker.
 */

export function HelperDrawer(): React.JSX.Element {
	const open = useHelper((s) => s.open);
	const saved = useHelper((s) => s.width);
	const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
	const [dragging, setDragging] = useState(false);

	useEffect(() => {
		const onResize = (): void => setWindowWidth(window.innerWidth);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent): void => {
			if (event.key === "Escape") useHelper.getState().close();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	const width = clampWidth(saved, windowWidth);

	// The left edge drags the width; it is saved when the drag ends.
	const startResize = (event: React.PointerEvent<HTMLDivElement>): void => {
		event.preventDefault();
		const startX = event.clientX;
		const startWidth = width;
		let latest = startWidth;
		setDragging(true);
		const move = (e: PointerEvent): void => {
			latest = clampWidth(startWidth + (startX - e.clientX), window.innerWidth);
			useHelper.setState({ width: latest });
		};
		const up = (): void => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			setDragging(false);
			useHelper.getState().setWidth(latest);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	return (
		<AnimatePresence>
			{open ? (
				<motion.aside
					key="helper"
					initial={{ x: "100%" }}
					animate={{ x: 0 }}
					exit={{ x: "100%" }}
					transition={{ type: "tween", ease: [0.2, 0.8, 0.2, 1], duration: 0.22 }}
					style={{ width }}
					className="absolute inset-y-0 right-0 z-30 flex flex-col border-l border-border bg-bg shadow-[-12px_0_40px_rgba(0,0,0,0.45)]"
				>
					<div
						role="separator"
						aria-orientation="vertical"
						aria-label="Drag to resize the Helper"
						title="Drag to resize"
						onPointerDown={startResize}
						className={`absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize ${dragging ? "bg-red/40" : "hover:bg-red/25"}`}
					/>
					<HelperBody where="drawer" />
				</motion.aside>
			) : null}
		</AnimatePresence>
	);
}

/** The Helper as a desk panel. */
export function HelperPanel(): React.JSX.Element {
	return (
		<div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg">
			<HelperBody where="panel" />
		</div>
	);
}

function HelperBody({ where }: { readonly where: "drawer" | "panel" }): React.JSX.Element {
	const workspace = useActiveWorkspace();
	const helperChatId = useChats((s) => s.helperChatId);
	const chat = useChats((s) => (s.helperChatId ? s.chats[s.helperChatId] : undefined));
	const choices = useModelChoices();
	const saved = useHelper((s) => s.saved);
	const [providers, setProviders] = useState<readonly ProviderState[] | null>(null);
	// The Helper's chat stays in the project it started in, even after switching desks.
	const chatWorkspace = useSettings((s) => (chat ? s.settings?.workspaces.find((w) => w.id === chat.workspaceId) : undefined));

	// Who is signed in, asked when the Helper appears (a sign-in may have happened since).
	useEffect(() => {
		let live = true;
		void window.teez.agents.setupStatus().then((list) => {
			if (live) setProviders(list);
		});
		return () => {
			live = false;
		};
	}, []);

	const ready = useMemo(() => new Set<AgentKind>((providers ?? []).filter((p) => p.installed && p.loggedIn).map((p) => p.id)), [providers]);
	const pick = useMemo(() => pickHelper(ready, saved, choices), [ready, saved, choices]);

	const start = async (text: string): Promise<void> => {
		if (!workspace || !pick) return;
		let id = helperChatId;
		if (!id || !chat || chat.agent !== pick.agent) {
			id = await useChats.getState().openChat(workspace.id, { agent: pick.agent, model: pick.model, helper: true, title: "TeezAI Helper" });
		} else if (chat.model !== pick.model) useChats.getState().setModel(id, pick.model);
		if (id) useChats.getState().send(id, text);
	};

	const button = "flex h-7 w-7 items-center justify-center text-muted hover:text-text disabled:opacity-40";
	return (
		<>
			<header className="flex items-center gap-2 border-b border-border px-3 py-2">
				<TeezIcon size={15} className="text-red-hot" />
				<span className="font-display text-lg tracking-wider text-text">TEEZAI</span>
				<span className="font-mono text-[10px] text-muted">helper</span>
				<div className="flex-1" />
				<HelperPicker pick={pick} ready={ready} />
				<button
					type="button"
					title="New Helper chat"
					aria-label="New Helper chat"
					disabled={!helperChatId}
					onClick={() => {
						const id = useChats.getState().helperChatId;
						if (id) useChats.getState().close(id);
					}}
					className={button}
				>
					<Plus size={15} />
				</button>
				{where === "drawer" ? (
					<>
						<button
							type="button"
							title="Put the Helper on the desk as a panel (drag it anywhere; close its tab to get the drawer back)"
							aria-label="Put on the desk"
							onClick={() => {
								useHelper.getState().close();
								revealPanel("helper");
							}}
							className={button}
						>
							<PanelRight size={15} />
						</button>
						<button type="button" title="Close (Esc)" aria-label="Close" onClick={() => useHelper.getState().close()} className={button}>
							<X size={15} />
						</button>
					</>
				) : (
					<button type="button" title="Take the Helper off the desk (it opens as a drawer again)" aria-label="Off the desk" onClick={() => closePanel("helper")} className={button}>
						<X size={15} />
					</button>
				)}
			</header>

			{providers === null ? (
				<div className="flex-1 p-4 font-mono text-xs text-muted">Checking which AIs are signed in…</div>
			) : ready.size === 0 ? (
				<div className="flex-1 space-y-3 overflow-y-auto p-4">
					<p className="font-mono text-xs text-muted">Sign in to at least one AI and TeezAI can start. Your existing subscription works; no terminal needed.</p>
					<ProviderSetupList onConnected={() => void window.teez.agents.setupStatus().then(setProviders)} />
				</div>
			) : !workspace ? (
				<div className="flex-1 p-4 font-mono text-xs text-muted">Open a project folder first: the Helper works in the project in front of you.</div>
			) : chat && chatWorkspace ? (
				<ChatBody chat={chat} workspace={chatWorkspace} />
			) : (
				<Greeting pick={pick} onAsk={(text) => void start(text)} />
			)}

			{ready.size > 0 && workspace ? <HelperComposer running={chat?.running ?? false} onSend={(text) => void start(text)} onStop={() => chat && useChats.getState().stop(chat.chatId)} /> : null}
		</>
	);
}

function Greeting({ pick, onAsk }: { readonly pick: HelperPick | null; readonly onAsk: (text: string) => void }): React.JSX.Element {
	return (
		<div className="flex-1 space-y-4 overflow-y-auto p-4">
			<div>
				<p className="font-display text-2xl tracking-wide text-text">Hey, I'm TeezAI.</p>
				<p className="mt-1 font-mono text-xs leading-relaxed text-muted">
					Ask me anything about TeezOS or your Brain. For a big job, set a chat's role to Orchestrator: it splits the work across your AIs, each in its own tab.
					{pick ? ` I'm running on ${agentName(pick.agent)}${pick.model ? ` (${pick.model})` : ""}; change it above.` : ""}
				</p>
			</div>
			<div className="space-y-2">
				{STARTERS.map((text) => (
					<button
						key={text}
						type="button"
						onClick={() => onAsk(text)}
						className="cut-corner block w-full border border-border bg-surface px-3 py-2 text-left font-mono text-xs text-text/90 hover:border-red/50"
					>
						{text}
					</button>
				))}
			</div>
		</div>
	);
}

function HelperPicker({ pick, ready }: { readonly pick: HelperPick | null; readonly ready: ReadonlySet<AgentKind> }): React.JSX.Element | null {
	const choices = useModelChoices();
	const loaded = useAgents((s) => s.agyModels.length + s.codexModels.length);
	const options = choices.filter((c) => ready.has(c.agent));
	if (!pick || options.length === 0) return null;
	const value = `${pick.agent}:${pick.model}`;
	const known = options.some((c) => `${c.agent}:${c.id}` === value);
	return (
		<select
			key={loaded}
			title="Which model answers (a change to another AI starts a new Helper chat)"
			value={value}
			onChange={(event) => {
				const [agent, ...rest] = event.target.value.split(":");
				if (agent === "claude" || agent === "codex" || agent === "agy") useHelper.getState().choose({ agent, model: rest.join(":") });
			}}
			className="min-w-0 max-w-[160px] border border-border bg-surface px-1.5 py-1 font-mono text-[11px] text-text outline-none"
		>
			{known ? null : <option value={value}>{`${agentName(pick.agent)} · ${pick.model || "default"}`}</option>}
			{options.map((c) => (
				<option key={`${c.agent}:${c.id}`} value={`${c.agent}:${c.id}`}>
					{`${agentName(c.agent)} · ${c.label}`}
				</option>
			))}
		</select>
	);
}

function HelperComposer({ running, onSend, onStop }: { readonly running: boolean; readonly onSend: (text: string) => void; readonly onStop: () => void }): React.JSX.Element {
	const [draft, setDraft] = useState("");
	const area = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		area.current?.focus();
	}, []);
	const submit = (): void => {
		const text = draft.trim();
		if (!text) return;
		onSend(text);
		setDraft("");
	};
	return (
		<div className="flex items-end gap-2 border-t border-border p-3">
			<textarea
				ref={area}
				value={draft}
				rows={Math.min(8, Math.max(2, draft.split("\n").length))}
				placeholder="Ask TeezAI about TeezOS or your Brain…"
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
						event.preventDefault();
						submit();
					}
				}}
				className="min-h-0 min-w-0 flex-1 resize-none border border-border bg-surface px-2.5 py-2 font-mono text-xs text-text outline-none focus:border-red/50"
			/>
			{running ? (
				<button type="button" title="Stop" aria-label="Stop" onClick={onStop} className="cut-corner flex h-9 w-9 shrink-0 items-center justify-center border border-border text-muted hover:text-text">
					<Square size={13} />
				</button>
			) : null}
			<button
				type="button"
				title="Send (Enter)"
				aria-label="Send"
				disabled={!draft.trim()}
				onClick={submit}
				className="cut-corner btn-hot flex h-9 w-9 shrink-0 items-center justify-center text-white disabled:opacity-40"
			>
				<Send size={13} />
			</button>
		</div>
	);
}
