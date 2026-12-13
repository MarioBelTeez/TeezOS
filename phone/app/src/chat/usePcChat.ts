import { useEffect, useRef, useState } from "react";
import { viewFromCards } from "../../../../src/shared/mirror.ts";
import { EMPTY_CHAT, type ChatView } from "../../../../src/renderer/chat/reduce.ts";
import { request } from "../api.ts";
import { reconnectDelay } from "../chat-stream.ts";
import { foldPc, parsePcEvent, settlesPc, type PcChat } from "../pc-stream.ts";

export type PcMeta = Omit<PcChat, "cards" | "running" | "sessionId">;

/**
 * One PC chat, live. Same shape as useChat: open the stream, read the chat,
 * fold what follows, re-read on the end of a turn and on the hub's signals,
 * and reopen a dead stream on a backoff while the app is visible.
 */
export function usePcChat(chatId: string | null) {
	const [view, setView] = useState<ChatView>(EMPTY_CHAT);
	const [meta, setMeta] = useState<PcMeta | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [epoch, setEpoch] = useState(0);
	const current = useRef(chatId);
	current.current = chatId;

	useEffect(() => {
		setView(EMPTY_CHAT);
		setMeta(null);
		setError(null);
	}, [chatId]);

	useEffect(() => {
		if (chatId === null) return;
		let closed = false;
		let ready = false;
		let attempt = 0;
		let gone = false;
		let source: EventSource | null = null;
		let retry: ReturnType<typeof setTimeout> | null = null;

		const refresh = async (): Promise<void> => {
			const result = await request<PcChat>(`/api/mirror/chats/${chatId}`);
			if (closed) return;
			if (!result.ok) {
				if (result.status === 404) {
					gone = true;
					if (retry) clearTimeout(retry);
					retry = null;
					source?.close();
					setError("That chat was closed on the PC.");
				} else setError(result.error);
				return;
			}
			ready = true;
			setError(null);
			const { cards, running, sessionId, ...rest } = result.data;
			setView(viewFromCards(cards, running, sessionId));
			setMeta(rest);
		};

		const open = (): void => {
			retry = null;
			if (gone || closed) return;
			const stream = new EventSource(`/api/mirror/chats/${chatId}/events`);
			source = stream;
			stream.onopen = () => {
				attempt = 0;
				void refresh();
			};
			stream.onmessage = (message: MessageEvent<string>) => {
				const event = parsePcEvent(message.data);
				if (!event || !ready) return;
				setView((view) => foldPc(view, event));
				if (settlesPc(event)) void refresh();
			};
			stream.onerror = () => {
				ready = false;
				if (stream.readyState !== EventSource.CLOSED || closed || gone) return;
				void refresh();
				if (document.visibilityState === "visible") retry = setTimeout(open, reconnectDelay(attempt++));
			};
		};

		open();
		return () => {
			closed = true;
			if (retry) clearTimeout(retry);
			source?.close();
		};
	}, [chatId, epoch]);

	useEffect(() => {
		const onVisible = (): void => {
			if (document.visibilityState === "visible") setEpoch((n) => n + 1);
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, []);

	return { view, meta, error };
}
