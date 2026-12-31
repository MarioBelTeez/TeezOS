import { useEffect } from "react";
import { formatMegabytes, kokoroDownloadBytes } from "../../shared/voice.ts";
import { dismissKokoroIntro, neededVoices, startKokoroDownload, useKokoroIntro } from "./kokoro-intro.ts";
import { isWindows } from "../platform.ts";

/**
 * The one-time notice the first voice button shows: TeezOS speaks with
 * Kokoro now, what the first use downloads, where to change it. While the
 * model downloads, its progress is here; "Got it" closes the notice and the
 * download carries on.
 */
export function KokoroIntro(): React.JSX.Element | null {
	const open = useKokoroIntro((s) => s.open);
	const variant = useKokoroIntro((s) => s.variant);
	const progress = useKokoroIntro((s) => s.progress);
	const error = useKokoroIntro((s) => s.error);
	const ready = useKokoroIntro((s) => s.ready);

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			dismissKokoroIntro();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	if (!open) return null;
	const voices = neededVoices().length;
	const gpuSize = formatMegabytes(kokoroDownloadBytes("gpu", voices));
	const cpuSize = formatMegabytes(kokoroDownloadBytes("cpu", voices));
	const size = variant === "gpu" ? `about ${gpuSize}` : variant === "cpu" ? `about ${cpuSize}` : `about ${gpuSize}, or ${cpuSize} on PCs without a graphics card it can use`;
	const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;

	return (
		<div role="dialog" aria-modal="true" aria-labelledby="kokoro-intro-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-xs">
			<div className="cut-corner relative w-full max-w-md overflow-hidden border border-red-hot/50 bg-bg shadow-[0_0_50px_rgba(232,0,45,0.22)]">
				<div className="h-1 w-full bg-linear-to-r from-red-hot via-red to-transparent" />
				<div className="space-y-3 px-6 pt-5 pb-4">
					<h2 id="kokoro-intro-title" className="font-display text-xl tracking-wider text-text">
						TeezOS now speaks with Kokoro
					</h2>
					<p className="text-[13px] leading-relaxed text-text/90">
						Kokoro is a free, natural-sounding voice that runs on your PC: nothing you hear is sent online, and it works offline.
					</p>
					<p className="text-[13px] leading-relaxed text-muted">
						The first time, TeezOS downloads the voice model ({size}): one shared model, plus {voices === 1 ? "the small file of your voice" : "a small file for each of the voices Auto uses (English, Italian, French)"}. {variant === "cpu" ? " This PC has no graphics card Kokoro can use, so it runs on the processor and may pause between sentences." : ""} Until it is ready, {isWindows ? "Windows'" : "your system's"} own voice speaks. You can change the voice, and download or remove other voices one by one or a language at a time, in Settings → Chat → Voice.
					</p>
					{progress ? (
						<div className="flex items-center gap-2 font-mono text-[11px] text-muted" aria-live="polite">
							<div className="h-1.5 flex-1 bg-surface ring-1 ring-border" role="progressbar" aria-label="Kokoro download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
								<div className="h-full bg-red-hot transition-[width]" style={{ width: `${percent}%` }} />
							</div>
							<span className="tabular-nums">
								{percent}% · {formatMegabytes(progress.received)}
							</span>
						</div>
					) : null}
					{ready ? <p className="font-mono text-[11px] text-text">Downloaded: replies now speak with Kokoro.</p> : null}
					{error ? (
						<p className="font-mono text-[11px] text-red">
							The download stopped: {error}{" "}
							<button type="button" onClick={() => void startKokoroDownload()} className="underline hover:text-text">
								Try again
							</button>
						</p>
					) : null}
				</div>
				<div className="flex justify-end border-t border-border bg-surface px-6 py-3">
					<button type="button" autoFocus onClick={dismissKokoroIntro} className="btn-hot cut-corner px-5 py-1.5 font-condensed text-[12px] font-semibold uppercase tracking-widest text-white">
						Got it
					</button>
				</div>
			</div>
		</div>
	);
}
