import { create } from "zustand";
import type { VoiceStatus } from "../../shared/voice.ts";
import { useSettings } from "./settings.ts";

/**
 * Voice in the window: which chats speak their replies, and Talk mode (one
 * chat at a time) with the phase it is in. The work itself is done by
 * voice/controller.ts; this is what the composer draws from.
 */

export type TalkPhase = "starting" | "listening" | "hearing" | "transcribing" | "thinking" | "speaking" | "asking";

type VoiceState = {
	/** A chat's own "speak replies" toggle; absent means the default from Settings → Chat → Voice. */
	readonly speakByChat: Readonly<Record<string, boolean>>;
	readonly talk: { readonly chatId: string; readonly phase: TalkPhase } | null;
	/** The last thing that went wrong or that you should know (shown in the Talk strip, or as a toast). */
	readonly message: string | null;
	readonly status: VoiceStatus | null;
	readonly setSpeak: (chatId: string, on: boolean) => void;
	readonly startTalk: (chatId: string) => void;
	readonly stopTalk: () => void;
	readonly setPhase: (phase: TalkPhase) => void;
	readonly setMessage: (message: string | null) => void;
	readonly refreshStatus: () => Promise<VoiceStatus>;
};

export const useVoice = create<VoiceState>((set, get) => ({
	speakByChat: {},
	talk: null,
	message: null,
	status: null,
	setSpeak: (chatId, on) => set({ speakByChat: { ...get().speakByChat, [chatId]: on } }),
	startTalk: (chatId) => set({ talk: { chatId, phase: "starting" }, message: null }),
	stopTalk: () => set({ talk: null }),
	setPhase: (phase) => {
		const talk = get().talk;
		if (talk && talk.phase !== phase) set({ talk: { ...talk, phase } });
	},
	setMessage: (message) => set({ message }),
	refreshStatus: async () => {
		const status = await window.teez.voice.status();
		set({ status });
		return status;
	},
}));

/** Whether a chat speaks its replies: its own toggle, else the default for new chats. */
export function speaksReplies(chatId: string, speakByChat = useVoice.getState().speakByChat): boolean {
	return speakByChat[chatId] ?? useSettings.getState().settings?.modules.chat.voice.speakReplies ?? false;
}
