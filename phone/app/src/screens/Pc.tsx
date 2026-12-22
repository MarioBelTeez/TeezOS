import { useEffect, useState, type ReactNode } from "react";
import { postJson, type ApiResult } from "../api.ts";
import type { Approve } from "../chat/Approval.tsx";
import { AttachButton, PendingImages, pastedImageFiles } from "../chat/Attachments.tsx";
import { pcMessageBody, useImageAttachments } from "../chat/attachments.ts";
import { Messages } from "../chat/Messages.tsx";
import { usePcChat } from "../chat/usePcChat.ts";
import { useResource } from "../components/hooks.ts";
import { Dot, Empty, ErrorLine, IconButton, ScreenHeader } from "../components/ui.tsx";
import { pcImageRefusal, pcSubtitle, type PcList } from "../pc-stream.ts";

/**
 * PC: the chats open in TeezOS on the PC (Phone mirror). The list shows which
 * are working and which wait for an answer; a chat opens live, and can be
 * replied to (with pictures, through the same + as the phone's own chats),
 * stopped, and have its approvals and questions answered. The chat keeps
 * running on the PC: nothing here can change its permissions.
 */

type Props = { active: boolean; routeId: string | null; onRoute: (id: string | null) => void };
type Failure = { text: string; offline: boolean };
const failureOf = (result: ApiResult<unknown>): Failure | null => (result.ok ? null : { text: result.error, offline: result.offline });

const LIST_REFRESH_MS = 4000;
const MAX_ROWS = 6;

function ChatList({ active, onOpen }: { active: boolean; onOpen: (id: string) => void }): ReactNode {
	const list = useResource<PcList>("/api/mirror", active, LIST_REFRESH_MS);
	const data = list.data;
	return (
		<section className="flex h-full flex-col">
			<ScreenHeader title="PC" />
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
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [failure, setFailure] = useState<Failure | null>(null);
	const attachments = useImageAttachments();
	const { images } = attachments;
	const offline = meta !== null && !meta.connected;
	const imageBlocked = meta ? pcImageRefusal(meta) : null;

	useEffect(() => {
		setText("");
		setFailure(null);
		attachments.clear();
	}, [chatId]);

	/** An answer to a question card goes as text only; the composer's pictures stay for the next message. */
	const deliver = async (message: string, withImages = false): Promise<boolean> => {
		setSending(true);
		const result = await postJson(`/api/mirror/chats/${chatId}/messages`, withImages ? pcMessageBody(message, images) : { text: message });
		setSending(false);
		setFailure(failureOf(result));
		// The PC echoes the message (and its pictures) into the chat once it has sent it, so it is not added here.
		return result.ok;
	};
	const send = async (): Promise<void> => {
		const message = text.trim();
		if (!message && images.length === 0) return;
		if (await deliver(message, images.length > 0)) {
			setText("");
			attachments.clear();
		}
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
				<div className="safe-x">
					<ErrorLine text={failure.text} offline={failure.offline} />
				</div>
			) : null}
			<div className="composer-dock safe-x glass shrink-0 border-t border-border pt-2 pb-2">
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
