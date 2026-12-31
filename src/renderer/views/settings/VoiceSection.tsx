import { useEffect, useMemo, useState } from "react";
import { useSettings } from "../../state/settings.ts";
import { useVoice } from "../../state/voice.ts";
import { useUi } from "../../state/ui.ts";
import { DEFAULT_ELEVEN_VOICE, MAX_ELEVEN_KEY, type TtsEngineId, type VoiceSettings } from "../../../shared/voice.ts";
import { speaker, systemVoices } from "../../voice/speaker.ts";
import { reconfigureVoice } from "../../voice/controller.ts";
import { Button, NumberField, Row, Section, Select, Segmented, Toggle, type Option } from "./controls.tsx";
import { KeyRow } from "./FeedPage.tsx";
import { KokoroRows } from "./KokoroRows.tsx";
import { kokoroLanguage } from "../../../shared/kokoro-voices.ts";
import { isMac, isWindows } from "../../platform.ts";

/**
 * Settings → Chat → Voice: whether new chats speak their replies, which
 * engine speaks (system, ElevenLabs, Kokoro on this PC), its voice and speed,
 * and Talk mode's summary of long replies.
 */

const ENGINES: readonly Option[] = [
	{ id: "system", label: "System" },
	{ id: "elevenlabs", label: "ElevenLabs" },
	{ id: "kokoro", label: "Kokoro (local, default)" },
];

/** Said in the language of the Kokoro voice picked, so an Italian or French voice is heard as it will speak. */
const TEST_SENTENCE: Readonly<Record<"en" | "it" | "fr", string>> = {
	en: "Hi, this is TeezOS. This is how your replies will sound.",
	it: "Ciao, sono TeezOS. Ecco come suoneranno le tue risposte.",
	fr: "Bonjour, ici TeezOS. Voici comment vos réponses vont sonner.",
};

function testSentence(voice: VoiceSettings): string {
	const language = voice.engine === "kokoro" ? kokoroLanguage(voice.kokoroVoice) : null;
	return TEST_SENTENCE[language === "it" || language === "fr" ? language : "en"];
}

export function VoiceSection(): React.JSX.Element | null {
	const voice = useSettings((s) => s.settings?.modules.chat.voice);
	const setModules = useSettings((s) => s.setModules);
	const status = useVoice((s) => s.status);
	const [systemList, setSystemList] = useState<readonly SpeechSynthesisVoice[]>([]);
	const [elevenList, setElevenList] = useState<readonly Option[] | null>(null);
	const [elevenError, setElevenError] = useState<string | null>(null);

	useEffect(() => {
		void useVoice.getState().refreshStatus();
		void systemVoices().then(setSystemList);
	}, []);

	const hasEleven = status?.elevenlabs ?? null;
	useEffect(() => {
		if (!hasEleven || voice?.engine !== "elevenlabs") return;
		let live = true;
		void window.teez.voice.elevenVoices().then((result) => {
			if (!live) return;
			if (result.ok) {
				setElevenList(result.voices.map((v) => ({ id: v.id, label: v.name })));
				setElevenError(null);
			} else setElevenError(result.message);
		});
		return () => {
			live = false;
		};
	}, [hasEleven, voice?.engine]);

	const systemOptions = useMemo<readonly Option[]>(
		() => [{ id: "", label: "Default" }, ...systemList.map((v) => ({ id: v.name, label: `${v.name} (${v.lang})${v.localService ? "" : " · online"}` }))],
		[systemList],
	);

	if (!voice) return null;
	const change = (patch: Partial<VoiceSettings>): void => {
		void setModules({ chat: { voice: { ...voice, ...patch } } });
	};

	const elevenOptions: readonly Option[] = (() => {
		const list = elevenList ?? [{ id: DEFAULT_ELEVEN_VOICE, label: "George (default)" }];
		return list.some((o) => o.id === voice.elevenVoiceId) ? list : [{ id: voice.elevenVoiceId, label: voice.elevenVoiceId }, ...list];
	})();

	return (
		<Section title="Voice">
			<Row label="Speak replies in new chats" hint="Each chat also has its own speaker button in the composer bar. Esc, a new message, Stop or the mic silence it.">
				<Toggle value={voice.speakReplies} label="Speak replies in new chats" onChange={(speakReplies) => change({ speakReplies })} />
			</Row>
			<Row
				label="Engine"
				hint={
					voice.engine === "system"
						? `${isWindows ? "Windows'" : "Your system's"} own voices: free and offline.`
						: voice.engine === "elevenlabs"
							? "ElevenLabs Flash v2.5, billed to your ElevenLabs account per character spoken."
							: "Kokoro 82M, on this PC: free, natural and offline after a one-time download. English, Italian and French voices (the Italian and French ones are fewer and rougher); other languages are read with the English voice."
				}
			>
				{/* A pick here is a choice: it is never replaced by a later default (see savedEngine). */}
				<Segmented value={voice.engine} options={ENGINES} onChange={(id) => change({ engine: id as TtsEngineId, engineChosen: true })} />
			</Row>
			{voice.engine === "system" ? (
				<Row label="System voice" hint={isWindows ? "Voices installed in Windows (Settings → Time & language → Speech adds more)." : isMac ? "Voices installed in macOS (System Settings → Accessibility → Spoken Content adds more)." : "Voices from speech-dispatcher. An empty list means it is not installed."}>
					<Select label="System voice" value={voice.systemVoice} options={systemOptions} onChange={(systemVoice) => change({ systemVoice, engineChosen: true })} />
				</Row>
			) : null}
			{voice.engine === "elevenlabs" ? (
				<>
					<KeyRow
						label="ElevenLabs key"
						hint="From elevenlabs.io → Developers → API keys (text to speech is enough). Stored encrypted on this PC; never shown again."
						placeholder="sk_…"
						has={hasEleven}
						looksValid={(key) => key.length >= 20 && key.length <= MAX_ELEVEN_KEY && /^[\x21-\x7e]+$/.test(key)}
						maxLength={MAX_ELEVEN_KEY}
						onSave={async (key) => {
							const result = await window.teez.voice.setElevenKey(key);
							if (!result.ok) {
								useUi.getState().toast(result.message, "error");
								return false;
							}
							// The key is there now: the speaker can switch to it.
							await reconfigureVoice();
							return true;
						}}
					/>
					<Row label="ElevenLabs voice" hint={elevenError ?? (hasEleven ? "Your account's voices." : "Add the key to list your voices.")}>
						<Select label="ElevenLabs voice" value={voice.elevenVoiceId} options={elevenOptions} onChange={(elevenVoiceId) => change({ elevenVoiceId })} />
					</Row>
				</>
			) : null}
			{voice.engine === "kokoro" ? <KokoroRows voice={voice.kokoroVoice} onVoice={(kokoroVoice) => change({ kokoroVoice })} /> : null}
			<Row label="Speed">
				<NumberField label="Speed" value={voice.rate} min={0.7} max={1.5} step={0.05} unit="×" onChange={(rate) => change({ rate })} />
			</Row>
			<Row label="Try it">
				<Button
					onClick={() => {
						speaker.stop();
						speaker.enqueue([testSentence(voice)]);
					}}
				>
					Say a test sentence
				</Button>
			</Row>
			<Row
				label="Talk mode: summarize long replies"
				hint="A reply longer than about 600 characters is spoken as two or three sentences (written by a small model on Groq, with the Feed key); the full reply stays on screen."
			>
				<Toggle value={voice.summarizeLong} label="Summarize long replies" onChange={(summarizeLong) => change({ summarizeLong })} />
			</Row>
		</Section>
	);
}
