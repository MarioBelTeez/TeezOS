import { create } from "zustand";
import { kokoroDownloadBytes, voiceEntryPlan, type KokoroVariant } from "../../shared/voice.ts";
import { KOKORO_AUTO, kokoroVoicesFor } from "../../shared/kokoro-voices.ts";
import { useSettings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { useVoice } from "../state/voice.ts";
import { reconfigureVoice } from "./controller.ts";

/**
 * Kokoro as the default voice (1.1.2): the first click on any voice button
 * (speak replies, Talk, the mic) shows a short notice once, and while Kokoro
 * is the engine and its model is not on this PC, the download starts there
 * and then, with its progress in the notice, rather than leaving the voice
 * quietly stuck on Windows' own. The notice is remembered in Settings
 * (`kokoroIntroSeen`), so it shows once per install.
 */

export type KokoroDownload = {
	readonly received: number;
	readonly total: number;
};

type IntroState = {
	readonly open: boolean;
	/** Which build this PC gets (the GPU one needs WebGPU); null until checked. */
	readonly variant: KokoroVariant | null;
	/** Set while a download runs. */
	readonly progress: KokoroDownload | null;
	readonly error: string | null;
	/** The download finished while the notice was up. */
	readonly ready: boolean;
};

export const useKokoroIntro = create<IntroState>(() => ({ open: false, variant: null, progress: null, error: null, ready: false }));

/** Whether WebGPU can run Kokoro here (then the full model on the GPU is worth its larger download). */
export async function hasWebGpu(): Promise<boolean> {
	const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
	if (!gpu) return false;
	try {
		return (await gpu.requestAdapter()) !== null;
	} catch {
		return false;
	}
}

/** The voices the current pick needs: all the first download fetches besides the shared model. */
export function neededVoices(): readonly string[] {
	return kokoroVoicesFor(useSettings.getState().settings?.modules.chat.voice.kokoroVoice ?? KOKORO_AUTO);
}

/** The build this PC downloads and how big that is with the voices the current pick needs. */
export async function kokoroVariantHere(): Promise<{ readonly variant: KokoroVariant; readonly bytes: number }> {
	const variant: KokoroVariant = (await hasWebGpu()) ? "gpu" : "cpu";
	return { variant, bytes: kokoroDownloadBytes(variant, neededVoices().length) };
}

let listening = false;

/** One listener for the whole window: the notice and a toast follow the download wherever it was started. */
function listen(): void {
	if (listening) return;
	listening = true;
	window.teez.voice.onKokoroProgress((p) => {
		if (!p.done) {
			useKokoroIntro.setState({ progress: { received: p.received, total: p.total }, error: null });
			return;
		}
		if (p.error) {
			useKokoroIntro.setState({ progress: null, error: p.error });
			return;
		}
		const wasWatching = useKokoroIntro.getState().open;
		useKokoroIntro.setState({ progress: null, error: null, ready: true });
		void reconfigureVoice();
		if (!wasWatching) useUi.getState().toast("The Kokoro voice is ready.", "info");
	});
}

/** Starts Kokoro's one-time download (a second call while one runs joins it in the main process). */
export async function startKokoroDownload(): Promise<void> {
	listen();
	const { variant, bytes } = await kokoroVariantHere();
	useKokoroIntro.setState({ variant, progress: { received: 0, total: bytes }, error: null, ready: false });
	void useVoice.getState().refreshStatus();
	// Only the voices the pick needs: the others are small files of their own (Settings → Chat → Voice).
	await window.teez.voice.kokoroDownload(variant, neededVoices()).catch((error: unknown) => {
		useKokoroIntro.setState({ progress: null, error: error instanceof Error ? error.message : String(error) });
	});
}

/**
 * Every voice button calls this before doing its job. The job itself is not
 * held up: replies speak with the system voice until Kokoro is ready.
 */
export function onVoiceButton(): void {
	const voice = useSettings.getState().settings?.modules.chat.voice;
	if (!voice) return;
	void (async () => {
		const status = await useVoice
			.getState()
			.refreshStatus()
			.catch(() => null);
		const plan = voiceEntryPlan(voice, status?.kokoro ?? null);
		if (!plan.showIntro && !plan.download) return;
		listen();
		if (useKokoroIntro.getState().variant === null) void kokoroVariantHere().then(({ variant }) => useKokoroIntro.setState({ variant }));
		useKokoroIntro.setState({ open: true, ready: false, error: null });
		if (plan.download) await startKokoroDownload();
	})();
}

/** "Got it": the notice is not shown again; a running download carries on (a toast says when it is ready). */
export function dismissKokoroIntro(): void {
	useKokoroIntro.setState({ open: false });
	const settings = useSettings.getState();
	const voice = settings.settings?.modules.chat.voice;
	if (voice && !voice.kokoroIntroSeen) settings.setModules({ chat: { voice: { ...voice, kokoroIntroSeen: true } } });
}
