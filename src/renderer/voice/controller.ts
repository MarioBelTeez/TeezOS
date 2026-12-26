import { chooseEngine, DEFAULT_VOICE, type VoiceSettings } from "../../shared/voice.ts";
import { useChats, type Chat } from "../state/chats.ts";
import { useSettings } from "../state/settings.ts";
import { eachWindow } from "../shell/windows.ts";
import { useUi } from "../state/ui.ts";
import { speaksReplies, useVoice, type TalkPhase } from "../state/voice.ts";
import { agentName } from "../chat/agent-options.ts";
import { ReplyReader, type ApprovalCard } from "./reader.ts";
import { speaker } from "./speaker.ts";
import { Mic, type MicFrame } from "./mic.ts";
import { EnergyVad, levelDb } from "./vad.ts";
import { ASK_AGAIN, LEFT_ON_SCREEN, approvalPrompt, matchApproval } from "./approval.ts";
import { LONG_REPLY_CHARS, isLikelyNoise, opening, splitSentences } from "./speakable.ts";
import { loadKokoro, unloadKokoro } from "./kokoro-engine.ts";

/**
 * Voice, wired to the chats. Installed once by the App.
 *
 * Speak replies: every chat with its toggle on gets a reader; what the reader
 * finds is queued on the one speaker. A message sent, a Stop, Esc or the mic
 * button silence it.
 *
 * Talk mode (one chat): listen → the VAD hears the end of a sentence →
 * Whisper → the message is sent → the reply is spoken (summarized when long)
 * → listen again. Talking over TeezOS stops it and is heard. A pending
 * approval is asked out loud and answered by voice.
 */

const isQuestion = (card: ApprovalCard): boolean => card.toolName === "AskUserQuestion" || card.toolName === "ask_question";
/** Shorter than this is a cough, not a sentence. */
const MIN_UTTERANCE_MS = 350;

class TalkSession {
	readonly chatId: string;
	readonly #mic = new Mic();
	readonly #vad = new EnergyVad();
	#level = 0;
	#transcribing = 0;
	#summarizing = false;
	#chain: Promise<void> = Promise.resolve();
	#approval: { card: ApprovalCard; misses: number } | null = null;
	readonly #given = new Set<string>();
	#stopped = false;
	readonly #offSpeaker: () => void;

	constructor(chatId: string) {
		this.chatId = chatId;
		this.#offSpeaker = speaker.subscribe((event) => {
			if (event.kind === "start") this.#vad.setPlayback(true, performance.now());
			if (event.kind === "idle") this.#vad.setPlayback(false, performance.now());
			this.refresh();
		});
	}

	async start(): Promise<void> {
		try {
			await this.#mic.start((frame) => this.#onFrame(frame));
		} catch (error) {
			// The strip goes with Talk mode, so the reason is a toast.
			useUi.getState().toast(error instanceof Error ? error.message : String(error), "error");
			useVoice.getState().stopTalk();
			return;
		}
		if (this.#stopped) {
			this.#mic.stop();
			return;
		}
		this.refresh();
	}

	stop(): void {
		this.#stopped = true;
		this.#offSpeaker();
		this.#mic.stop();
		speaker.stop();
	}

	get level(): number {
		return this.#level;
	}

	#onFrame(frame: MicFrame): void {
		const db = levelDb(frame.samples);
		// -60 dB → 0, -10 dB → 1, for the meter.
		this.#level = Math.max(0, Math.min(1, (db + 60) / 50));
		const event = this.#vad.push(db, frame.at);
		if (!event) return;
		if (event.kind === "start") {
			// Barge-in: you talk, TeezOS stops.
			if (speaker.speaking) speaker.stop();
			this.#mic.beginCapture();
		} else {
			const wav = this.#mic.endCapture();
			if (wav && event.durationMs >= MIN_UTTERANCE_MS) this.#heard(wav);
		}
		this.refresh();
	}

	#heard(wav: Uint8Array): void {
		this.#transcribing += 1;
		this.refresh();
		const transcription = window.teez.voice.transcribe(wav, "audio/wav");
		// Sentences are handled in the order they were said, even if Groq answers out of order.
		this.#chain = this.#chain.then(async () => {
			const result = await transcription.catch((error: unknown) => ({ ok: false as const, message: String(error) }));
			this.#transcribing -= 1;
			if (this.#stopped) return;
			if (!result.ok) {
				if (result.message !== "No speech was heard.") useVoice.getState().setMessage(result.message);
			} else this.#handle(result.text);
			this.refresh();
		});
	}

	#handle(text: string): void {
		const approval = this.#approval;
		if (approval) {
			const decision = matchApproval(text);
			if (decision) {
				this.#approval = null;
				this.#given.add(approval.card.requestId);
				useChats.getState().approve(this.chatId, approval.card.requestId, decision);
				speaker.enqueue([decision === "allow" ? "Allowed." : "Denied."]);
				return;
			}
			if (approval.misses === 0) {
				approval.misses = 1;
				speaker.enqueue([ASK_AGAIN]);
			} else {
				this.#approval = null;
				this.#given.add(approval.card.requestId);
				speaker.enqueue([LEFT_ON_SCREEN]);
			}
			return;
		}
		if (isLikelyNoise(text)) return;
		useVoice.getState().setMessage(null);
		useChats.getState().send(this.chatId, text);
	}

	/** An approval started waiting in this chat. */
	ask(card: ApprovalCard, chat: Chat): void {
		const name = agentName(chat.agent);
		if (isQuestion(card)) {
			speaker.enqueue([`${name} has a question for you on the screen.`]);
			return;
		}
		if (this.#approval || this.#given.has(card.requestId)) return;
		this.#approval = { card, misses: 0 };
		speaker.enqueue([approvalPrompt(name, card.toolName, card.input)]);
		this.refresh();
	}

	/** The chat's cards changed: an approval answered on screen is no longer asked. */
	sync(chat: Chat): void {
		const approval = this.#approval;
		if (approval) {
			const card = chat.cards.find((c) => c.kind === "approval" && c.requestId === approval.card.requestId);
			if (!card || (card.kind === "approval" && card.decision !== "pending")) this.#approval = null;
		}
		this.refresh();
	}

	/** The turn ended: say the reply, or its summary when it is long. */
	async reply(prose: string, tools: string): Promise<void> {
		const settings = voiceSettings();
		if (settings.summarizeLong && prose.length > LONG_REPLY_CHARS) {
			this.#summarizing = true;
			this.refresh();
			const summary = await window.teez.voice.summarize(prose).catch(() => ({ ok: false as const, message: "" }));
			this.#summarizing = false;
			if (this.#stopped) return;
			speaker.enqueue(summary.ok ? splitSentences(summary.text) : [...splitSentences(opening(prose)), "The rest is on the screen."]);
			this.refresh();
			return;
		}
		const sentences = splitSentences(prose);
		speaker.enqueue(sentences.length > 0 ? sentences : [tools || "Done."]);
		this.refresh();
	}

	refresh(): void {
		if (this.#stopped) return;
		const chat = useChats.getState().chats[this.chatId];
		let phase: TalkPhase;
		if (this.#vad.speaking) phase = "hearing";
		else if (speaker.speaking) phase = "speaking";
		else if (this.#transcribing > 0) phase = "transcribing";
		else if (this.#approval) phase = "asking";
		else if (this.#summarizing || chat?.running) phase = "thinking";
		else phase = "listening";
		useVoice.getState().setPhase(phase);
	}
}

function voiceSettings(): VoiceSettings {
	return useSettings.getState().settings?.modules.chat.voice ?? DEFAULT_VOICE;
}

let session: TalkSession | null = null;

/** The Talk strip's meter: the mic while listening, the voice while speaking. */
export function talkLevel(): number {
	if (!session) return 0;
	return speaker.speaking ? speaker.level() : session.level;
}

/** Silence, from anywhere (the mic button, a Stop). */
export function stopSpeaking(): void {
	speaker.stop();
}

/** Applies Settings → Chat → Voice to the speaker, falling back to the system voice when the pick cannot work yet. */
export function reconfigureVoice(): Promise<void> {
	return configureSpeaker();
}

async function configureSpeaker(): Promise<void> {
	const v = voiceSettings();
	const status = await useVoice.getState().refreshStatus().catch(() => null);
	if (!status) return;
	let choice = chooseEngine(v.engine, status);
	if (choice.engine === "kokoro") {
		const loaded = await loadKokoro(status.kokoroVariant ?? "cpu").catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
		if (typeof loaded === "string") choice = { engine: "system", notice: `The Kokoro voice could not start (${loaded}); using the system voice.` };
	}
	if (choice.engine !== "kokoro") unloadKokoro();
	speaker.configure({ engine: choice.engine, systemVoice: v.systemVoice, elevenVoiceId: v.elevenVoiceId, kokoroVoice: v.kokoroVoice, rate: v.rate });
	if (choice.notice && v.engine !== "system") useVoice.getState().setMessage(choice.notice);
}

export function installVoice(): () => void {
	const readers = new Map<string, ReplyReader>();

	const sync = (): void => {
		const { chats } = useChats.getState();
		const { talk, speakByChat } = useVoice.getState();
		// Talk follows its chat: closing the chat ends it.
		if (talk && !chats[talk.chatId]) useVoice.getState().stopTalk();
		if (session && session.chatId !== useVoice.getState().talk?.chatId) {
			session.stop();
			session = null;
		}
		const talkId = useVoice.getState().talk?.chatId ?? null;
		if (talkId && !session) {
			session = new TalkSession(talkId);
			void session.start();
		}

		for (const [chatId, reader] of readers) {
			const chat = chats[chatId];
			const voiced = chat && (chatId === talkId || speaksReplies(chatId, speakByChat));
			if (!voiced) {
				readers.delete(chatId);
				// Turned off while speaking: be quiet.
				if (speaker.speaking) speaker.stop();
				continue;
			}
			reader.setMode(chatId === talkId ? "turn" : "stream");
		}

		for (const chat of Object.values(chats)) {
			const voiced = chat.chatId === talkId || speaksReplies(chat.chatId, speakByChat);
			if (!voiced) continue;
			let reader = readers.get(chat.chatId);
			if (!reader) {
				reader = new ReplyReader(chat, chat.chatId === talkId ? "turn" : "stream");
				readers.set(chat.chatId, reader);
				continue;
			}
			const out = reader.update(chat);
			if (out.interrupted) speaker.stop();
			if (out.utterances.length > 0) speaker.enqueue(out.utterances);
			for (const card of out.approvals) {
				if (chat.chatId === talkId && session) session.ask(card, chat);
				else speaker.enqueue([`${agentName(chat.agent)} is waiting for your approval.`]);
			}
			if (out.turnDone && session && chat.chatId === talkId) void session.reply(out.turnDone.prose, out.turnDone.tools);
			if (session && chat.chatId === talkId) session.sync(chat);
		}
	};

	const offChats = useChats.subscribe(sync);
	const offVoice = useVoice.subscribe((state, previous) => {
		if (state.talk?.chatId !== previous.talk?.chatId || state.speakByChat !== previous.speakByChat) sync();
	});
	let lastVoice = useSettings.getState().settings?.modules.chat.voice;
	const offSettings = useSettings.subscribe((state) => {
		const next = state.settings?.modules.chat.voice;
		if (next === lastVoice) return;
		lastVoice = next;
		void configureSpeaker();
		sync();
	});
	const offSpeaker = speaker.subscribe((event) => {
		if (event.kind === "error") {
			if (useVoice.getState().talk) useVoice.getState().setMessage(event.message);
			else useUi.getState().toast(`${event.message} Using the system voice for now.`, "error");
		}
	});

	// Esc: leave Talk mode, or else stop speaking. It does not also stop the turn.
	const onKey = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		if (useVoice.getState().talk) {
			useVoice.getState().stopTalk();
		} else if (speaker.speaking) {
			speaker.stop();
		} else return;
		event.preventDefault();
		event.stopPropagation();
	};
	const offKeys = eachWindow((win) => {
		win.addEventListener("keydown", onKey, true);
		return () => win.removeEventListener("keydown", onKey, true);
	});

	void configureSpeaker();
	sync();

	return () => {
		offChats();
		offVoice();
		offSettings();
		offSpeaker();
		offKeys();
		session?.stop();
		session = null;
		speaker.stop();
	};
}
