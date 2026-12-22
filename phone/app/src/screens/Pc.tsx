import { useEffect, useRef, useState, type ReactNode } from "react";
import { postJson, type ApiResult } from "../api.ts";
import type { Approve } from "../chat/Approval.tsx";
import { AttachButton, PendingImages, pastedImageFiles } from "../chat/Attachments.tsx";
import { pcMessageBody, useImageAttachments } from "../chat/attachments.ts";
import { Messages } from "../chat/Messages.tsx";
import { DictationStatus, MicButton } from "../chat/MicButton.tsx";
import { useDictation } from "../chat/useDictation.ts";
import { usePcChat } from "../chat/usePcChat.ts";
import { useResource } from "../components/hooks.ts";
import { SettingsSheet } from "../components/SettingsSheet.tsx";
import { Dot, Empty, ErrorLine, IconButton, ScreenHeader } from "../components/ui.tsx";
import { browserStorage, createDraft, type Draft } from "../draft.ts";
import { attemptFor, outcomeOf, type SendAttempt } from "../pc-send.ts";
import { dictationAutoSend, joinDictation } from "../voice.ts";
import { pcImageRefusal, pcSubtitle, type PcList } from "../pc-stream.ts";

/**
 * PC: the chats open in TeezOS on the PC (Phone mirror). The list shows which
 * are working and which wait for an answer; a chat opens live, and can be
 * replied to (with pictures, through the same + as the phone's own chats),
 * stopped, and have its approvals and questions answered. The chat keeps
 * running on the PC: nothing here can change its permissions.
 */

type Props = { active: boolean; routeId: string | null; onRoute: (id: string | null) => void };
/** `retry`: the PC did not confirm the message; it is still in the box and can go again. */
type Failure = { text: string; offline: boolean; retry?: boolean };
const failureOf = (result: ApiResult<unknown>): Failure | null => (result.ok ? null : { text: result.error, offline: result.offline });
/** The message last tried, for Retry: `fromComposer` clears the box once it is through. */
type Pending = { message: string; withImages: boolean; fromComposer: boolean };

const storage = browserStorage();
/** Each PC chat keeps its own half-typed reply, across chats and app launches. */
const pcDraft = (chatId: string): Draft => createDraft(storage, `pc:${chatId}`);
const DELIVERED_MS = 2500;

const LIST_REFRESH_MS = 4000;
const MAX_ROWS = 6;

function ChatList({ active, onOpen }: { active: boolean; onOpen: (id: string) => void }): ReactNode {
	const list = useResource<PcList>("/api/mirror", active, LIST_REFRESH_MS);
	const data = list.data;
	const [settings, setSettings] = useState(false);
	return (
		<section className="flex h-full flex-col">
			<ScreenHeader
				title="PC"
				right={
					<IconButton label="Settings" onClick={() => setSettings(true)}>
						⚙
					</IconButton>
				}
			/>
			{settings ? <SettingsSheet onClose={() => setSettings(false)} /> : null}
			<div className="scroll-y safe-x min-h-0 flex-1 py-3">
				{list.error ? <ErrorLine text={list.error.text} offline={list.error.offline} /> : null}
				{data ? (
					<p className="mb-3 flex items-center gap-2 font-mono text-[13px] text-muted">
						<Dot tone={data.connected ? "ok" : "idle"} />
						{data.connected ? "PC connected" : data.chats.length > 0 ? "PC offline · showing the last state" : "PC offline"}
					</p>
				) : null}
				{data && data.chats.length === 0 ? (
					<Empty>{data.connected ? "No chats open on the PC." : "In TeezOS on the PC, turn on Settings → Chat → Phone mirror."}</Empty>
				) : null}
				<ul className="flex flex-col gap-2">
					{data?.chats.map((chat) => (
						<li key={chat.id}>
							<button
								type="button"
								onClick={() => onOpen(chat.id)}
								className="flex min-h-14 w-full items-center gap-3 border border-border bg-surface px-3 py-2 text-left active:bg-surface-2"
							>
								<Dot tone={chat.waiting ? "warn" : chat.running ? "live" : "idle"} />
								<span className="min-w-0 flex-1">
									<span className="block truncate text-[16px]">{chat.title}</span>
									<span className="block truncate font-mono text-[12px] text-muted">{pcSubtitle(chat)}</span>
								</span>
								{chat.waiting ? <span className="shrink-0 font-mono text-[12px] text-amber">Needs you</span> : null}
							</button>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}

function ChatView({ chatId, onBack }: { chatId: string; onBack: () => void }): ReactNode {
	const { view, meta, error } = usePcChat(chatId);
	const draft = useRef(pcDraft(chatId));
	const [text, setTextState] = useState(() => draft.current.text());
	const [sending, setSending] = useState(false);
	const [failure, setFailure] = useState<Failure | null>(null);
	const [delivered, setDelivered] = useState(false);
	const attachments = useImageAttachments();
	const { images } = attachments;
	const offline = meta !== null && !meta.connected;
	const imageBlocked = meta ? pcImageRefusal(meta) : null;
	const attempt = useRef<SendAttempt | null>(null);
	const pending = useRef<Pending | null>(null);

	const setText = (value: string): void => {
		draft.current.set(value);
		setTextState(value);
	};

	useEffect(() => {
		draft.current = pcDraft(chatId);
		setTextState(draft.current.text());
		setFailure(null);
		setDelivered(false);
		attempt.current = null;
		pending.current = null;
		attachments.clear();
	}, [chatId]);

	useEffect(() => {
		if (!delivered) return;
		const timer = setTimeout(() => setDelivered(false), DELIVERED_MS);
		return () => clearTimeout(timer);
	}, [delivered]);

	/**
	 * Sends and waits for the PC to confirm it. An answer to a question card goes
	 * as text only; the composer's pictures stay for the next message. True once
	 * it went through; a message the PC did not confirm stays put, with Retry.
	 */
	const deliver = async (message: string, withImages = false, fromComposer = false): Promise<boolean> => {
		const sentImages = withImages ? images : [];
		attempt.current = attemptFor(attempt.current, message, sentImages);
		pending.current = { message, withImages, fromComposer };
		setSending(true);
		setDelivered(false);
		const body = { ...(withImages ? pcMessageBody(message, sentImages) : { text: message }), id: attempt.current.id };
		const result = await postJson<{ delivered?: boolean | null }>(`/api/mirror/chats/${chatId}/messages`, body);
		setSending(false);
		const outcome = outcomeOf(result);
		if (outcome === "not-delivered") {
			setFailure({ text: result.ok ? "" : result.error, offline: false, retry: true });
			return false;
		}
		setFailure(failureOf(result));
		if (outcome === "failed") return false;
		attempt.current = null;
		pending.current = null;
		// Only a PC that confirmed gets the tick; an older one is not said to have it.
		setDelivered(outcome === "delivered");
		// The PC echoes the message (and its pictures) into the chat once it has sent it, so it is not added here.
		return true;
	};
	const clearComposer = (sent: string): void => {
		// Only what was sent clears: text typed while it was on its way stays.
		if (draft.current.text().trim() === sent) setText("");
		attachments.clear();
	};
	const sendText = async (message: string): Promise<void> => {
		if (!message && images.length === 0) return;
		if (await deliver(message, images.length > 0, true)) clearComposer(message);
	};
	const send = (): Promise<void> => sendText(text.trim());
	const dictation = useDictation((heard) => {
		const next = joinDictation(draft.current.text(), heard);
		setText(next);
		if (dictationAutoSend(storage) && !offline && !sending) void sendText(next.trim());
	});
	const retry = async (): Promise<void> => {
		const last = pending.current;
		if (!last) return;
		if ((await deliver(last.message, last.withImages, last.fromComposer)) && last.fromComposer) clearComposer(last.message);
	};
	const addImages = (files: FileList | File[]): void => {
		if (imageBlocked) attachments.setError(imageBlocked);
		else void attachments.add(files);
	};
	const canSend = !offline && !sending && (text.trim() !== "" || images.length > 0);
	const stop = (): void => void postJson(`/api/mirror/chats/${chatId}/stop`, {}).then((result) => setFailure(failureOf(result)));
	const approve: Approve = (requestId, decision, updatedInput) =>
		void postJson(`/api/mirror/chats/${chatId}/approve`, { requestId, decision, ...(updatedInput ? { updatedInput } : {}) }).then((result) => setFailure(failureOf(result)));

	const rows = Math.min(MAX_ROWS, Math.max(1, text.split("\n").length));
	return (
		<section className="flex h-full flex-col">
			<ScreenHeader
				title={meta?.title ?? "PC chat"}
				left={
					<IconButton label="Back to PC chats" onClick={onBack}>
						‹ PC
					</IconButton>
				}
			/>
			<div className="scroll-y safe-x min-h-0 flex-1">
				{meta ? <p className="pt-2 text-center font-mono text-[12px] text-muted">{pcSubtitle(meta)}</p> : null}
				{offline ? <ErrorLine text="The PC is offline. This is the chat as it last was." offline /> : null}
				{error ? <ErrorLine text={error} /> : null}
				<Messages cards={view.cards} streamingId={view.streamingId} running={view.running} {...(offline ? {} : { onApprove: approve, onAnswer: (answer: string) => void deliver(answer) })} empty={<Empty>Nothing in this chat yet.</Empty>} />
			</div>
			{failure ? (
				<div className="safe-x flex items-center gap-2">
					<div className="min-w-0 flex-1">
						<ErrorLine text={failure.retry ? "Not delivered: the PC did not confirm it." : failure.text} offline={failure.offline} />
					</div>
					{failure.retry ? (
						<button type="button" disabled={sending || offline} onClick={() => void retry()} className="btn-hot h-11 shrink-0 px-3 font-display text-[18px] tracking-wider">
							{sending ? "…" : "Retry"}
						</button>
					) : null}
				</div>
			) : null}
			{delivered ? <p className="safe-x py-1 text-center font-mono text-[13px] text-ok">Delivered to the PC</p> : null}
			<div className="composer-dock safe-x glass shrink-0 border-t border-border pt-2 pb-2">
				<DictationStatus state={dictation.state} />
				<PendingImages images={images} error={attachments.error} onRemove={attachments.remove} />
				<form
					className="flex items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						void send();
					}}
				>
					<AttachButton disabled={offline || sending} blocked={imageBlocked} onBlocked={attachments.setError} onFiles={addImages} />
					<textarea
						className="input max-h-48 min-h-11 flex-1 resize-none"
						rows={rows}
						value={text}
						placeholder={offline ? "The PC is offline" : "Reply on the PC…"}
						enterKeyHint="send"
						aria-label="Message to the PC chat"
						disabled={offline}
						onChange={(event) => setText(event.target.value)}
						onPaste={(event) => {
							const files = pastedImageFiles(event.clipboardData);
							if (files.length === 0) return;
							event.preventDefault();
							addImages(files);
						}}
					/>
					<MicButton state={dictation.state} disabled={offline || sending} onPress={() => void dictation.press()} onRelease={dictation.release} />
					{view.running && !offline ? (
						<button type="button" onClick={stop} className="h-11 min-w-16 border border-red px-3 font-display text-[20px] tracking-wider text-red-hot active:bg-red/20">
							Stop
						</button>
					) : null}
					<button type="submit" disabled={!canSend} className="btn-hot h-11 min-w-16 px-3 font-display text-[20px] tracking-wider">
						{sending ? "…" : "Send"}
					</button>
				</form>
			</div>
		</section>
	);
}

export function Pc({ active, routeId, onRoute }: Props): ReactNode {
	return routeId ? <ChatView chatId={routeId} onBack={() => onRoute(null)} /> : <ChatList active={active} onOpen={(id) => onRoute(id)} />;
}
