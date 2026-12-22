import { useEffect, useState } from "react";
import { useVoice } from "../../state/voice.ts";
import { useUi } from "../../state/ui.ts";
import { KOKORO_VOICES } from "../../../shared/voice.ts";
import { reconfigureVoice } from "../../voice/controller.ts";
import { unloadKokoro } from "../../voice/kokoro-engine.ts";
import { Button, Row, Select, type Option } from "./controls.tsx";

/**
 * Kokoro on this PC: the one-time download of its model (into the app's
 * data folder, never the installer), with progress, and its voice.
 */

const VOICE_OPTIONS: readonly Option[] = KOKORO_VOICES.map((id) => {
	const accent = id.startsWith("b") ? "British" : "American";
	const gender = id[1] === "f" ? "female" : "male";
	const name = id.slice(3);
	return { id, label: `${name.charAt(0).toUpperCase()}${name.slice(1)} · ${accent} ${gender}` };
});

const mb = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

/** Whether WebGPU can run Kokoro here (then the full model on the GPU is worth its larger download). */
async function hasWebGpu(): Promise<boolean> {
	const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
	if (!gpu) return false;
	try {
		return (await gpu.requestAdapter()) !== null;
	} catch {
		return false;
	}
}

export function KokoroRows({ voice, onVoice }: { readonly voice: string; readonly onVoice: (voice: string) => void }): React.JSX.Element {
	const state = useVoice((s) => s.status?.kokoro ?? null);
	const variant = useVoice((s) => s.status?.kokoroVariant ?? null);
	const [progress, setProgress] = useState<{ received: number; total: number } | null>(null);

	useEffect(
		() =>
			window.teez.voice.onKokoroProgress((p) => {
				if (p.done) {
					setProgress(null);
					if (p.error) useUi.getState().toast(`The Kokoro download stopped: ${p.error}`, "error");
					void reconfigureVoice();
				} else setProgress({ received: p.received, total: p.total });
			}),
		[],
	);

	const [gpu, setGpu] = useState<boolean | null>(null);
	useEffect(() => {
		void hasWebGpu().then(setGpu);
	}, []);

	const download = async (): Promise<void> => {
		setProgress({ received: 0, total: 1 });
		void useVoice.getState().refreshStatus();
		await window.teez.voice.kokoroDownload((await hasWebGpu()) ? "gpu" : "cpu");
	};

	if (state !== "ready") {
		const busy = state === "downloading" || progress !== null;
		const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;
		const hint =
			gpu === false
				? "No usable graphics card was found, so the CPU build is downloaded (about 105 MB). It is slower than real time on most PCs: expect pauses between sentences. Works offline after."
				: "A one-time download from Hugging Face (about 340 MB) into TeezOS's data folder; it runs on your graphics card, faster than real time, and works offline after. Until then the system voice speaks.";
		return (
			<Row label="Kokoro model" hint={hint}>
				{busy ? (
					<div className="flex min-w-56 flex-1 items-center gap-2 font-mono text-[11px] text-muted">
						<div className="h-1.5 flex-1 bg-surface ring-1 ring-border">
							<div className="h-full bg-red-hot transition-[width]" style={{ width: `${percent}%` }} />
						</div>
						<span className="tabular-nums">{progress ? `${percent}% · ${mb(progress.received)}` : "starting…"}</span>
					</div>
				) : (
					<Button tone="hot" onClick={() => void download()}>
						Download Kokoro
					</Button>
				)}
			</Row>
		);
	}

	return (
		<>
			<Row label="Kokoro voice" hint="Kokoro reads English only: a reply in Italian or French sounds wrong. ElevenLabs or a system voice for those.">
				<Select label="Kokoro voice" value={voice} options={VOICE_OPTIONS} onChange={onVoice} />
			</Row>
			<Row label="Kokoro model" hint={variant === "gpu" ? "Downloaded; runs on your graphics card." : "Downloaded; runs on the CPU (slower than real time on most PCs)."}>
				<Button
					tone="danger"
					onClick={() => {
						unloadKokoro();
						void window.teez.voice.kokoroRemove().then(() => reconfigureVoice());
					}}
				>
					Remove download
				</Button>
			</Row>
		</>
	);
}
