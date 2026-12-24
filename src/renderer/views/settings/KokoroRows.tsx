import { useCallback, useEffect, useState } from "react";
import { useVoice } from "../../state/voice.ts";
import { useUi } from "../../state/ui.ts";
import { KOKORO_AUTO, kokoroLanguage, kokoroPacks, kokoroVoiceOptions, kokoroVoicesFor, type KokoroPack } from "../../../shared/kokoro-voices.ts";
import { reconfigureVoice } from "../../voice/controller.ts";
import { unloadKokoro } from "../../voice/kokoro-engine.ts";
import { hasWebGpu } from "../../voice/kokoro-intro.ts";
import { formatMegabytes, KOKORO_VOICE_BYTES, kokoroDownloadBytes, kokoroModelBytes } from "../../../shared/voice.ts";
import { Button, Row, Select } from "./controls.tsx";

/**
 * Kokoro on this PC: the one-time download of its model (into the app's
 * data folder, never the installer), with progress, and its voice. The model
 * is shared by every voice; each voice is a small file of its own, downloaded
 * and removed one by one or a language at a time (`VoicePacks`).
 */

/** Grouped by language (English US, English UK, Italiano, Français), Auto first. */
const VOICE_OPTIONS = kokoroVoiceOptions();

/** What the picked voice does with a reply in another language. */
function voiceHint(voice: string): string {
	const rougher = "Italian and French voices are fewer and rougher than the English ones.";
	if (voice === KOKORO_AUTO) return `Auto reads each sentence with Heart (English), Sara (Italian) or Siwis (French), by its words. ${rougher}`;
	const language = kokoroLanguage(voice);
	if (language === "it" || language === "fr") return `${rougher} Text in another language is read with ${language === "it" ? "Italian" : "French"} pronunciation; Auto switches by language.`;
	return "An Italian or French reply sounds wrong in an English voice; Auto switches voice by language.";
}

const mb = formatMegabytes;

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
		// The shared model and only the voice(s) picked; the rest are small files of their own.
		await window.teez.voice.kokoroDownload((await hasWebGpu()) ? "gpu" : "cpu", kokoroVoicesFor(voice));
	};

	if (state !== "ready") {
		const busy = state === "downloading" || progress !== null;
		const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;
		const voices = kokoroVoicesFor(voice).length;
		const what = `one shared model plus ${voices === 1 ? "the picked voice" : `the ${voices} voices Auto uses`} (other voices are about 0.5 MB each, added later)`;
		const hint =
			gpu === false
				? `No usable graphics card was found, so the CPU build is downloaded (about ${mb(kokoroDownloadBytes("cpu", voices))}: ${what}). It is slower than real time on most PCs: expect pauses between sentences. Works offline after.`
				: `A one-time download from Hugging Face (about ${mb(kokoroDownloadBytes("gpu", voices))}: ${what}) into TeezOS's data folder; it runs on your graphics card, faster than real time, and works offline after. Until then the system voice speaks.`;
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
			<Row label="Kokoro voice" hint={voiceHint(voice)}>
				<Select
					label="Kokoro voice"
					value={voice}
					options={VOICE_OPTIONS}
					onChange={(next) => {
						onVoice(next);
						// A picked voice that is not here yet is fetched now (half a megabyte), not on its first sentence.
						void window.teez.voice.kokoroVoicesDownload(kokoroVoicesFor(next));
					}}
				/>
			</Row>
			<VoicePacks voice={voice} />
			<Row
				label="Kokoro model"
				hint={`${variant === "gpu" ? "Downloaded; runs on your graphics card" : "Downloaded; runs on the CPU (slower than real time on most PCs)"}. Shared by every voice (about ${mb(kokoroModelBytes(variant ?? "cpu"))}). Removing it removes the voices too.`}
			>
				<Button
					tone="danger"
					onClick={() => {
						if (!window.confirm("Remove the Kokoro model and all downloaded voices from this PC?")) return;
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

/** "1.6 MB", "0.5 MB": voice files are too small for whole megabytes. */
const smallMb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;

/**
 * The voices on this PC, by language: each can be downloaded or removed on
 * its own, or a whole language in one click. The voices the current pick
 * uses cannot be removed while it is picked.
 */
function VoicePacks({ voice }: { readonly voice: string }): React.JSX.Element {
	const [onDisk, setOnDisk] = useState<ReadonlySet<string> | null>(null);
	const [busy, setBusy] = useState(false);
	const [open, setOpen] = useState<string | null>(null);
	const reload = useCallback(() => void window.teez.voice.kokoroVoices().then((ids) => setOnDisk(new Set(ids))), []);

	useEffect(() => {
		reload();
		return window.teez.voice.onKokoroVoicesProgress((p) => {
			if (!p.done) return;
			if (p.error) useUi.getState().toast(`The voice download stopped: ${p.error}`, "error");
			reload();
		});
	}, [reload]);

	const download = async (ids: readonly string[]): Promise<void> => {
		if (ids.length === 0) return;
		setBusy(true);
		await window.teez.voice.kokoroVoicesDownload(ids);
		setBusy(false);
		reload();
	};
	const remove = async (ids: readonly string[]): Promise<void> => {
		if (ids.length === 0) return;
		const name = kokoroVoiceOptions().find((o) => o.id === ids[0])?.label.split(" · ")[0] ?? ids[0];
		const what = ids.length === 1 ? `the voice “${name}”` : `these ${ids.length} voices`;
		if (!window.confirm(`Remove ${what} from this PC? You can download it again later.`)) return;
		setBusy(true);
		const done = await window.teez.voice.kokoroVoicesRemove(ids);
		setBusy(false);
		if (!done) useUi.getState().toast("Wait for the download to finish, then remove voices.", "error");
		reload();
	};

	const packs = onDisk ? kokoroPacks(onDisk, voice) : [];
	const total = onDisk ? onDisk.size : 0;
	return (
		<Row
			label="Voices on this PC"
			hint={`Each voice is a small file (about ${smallMb(KOKORO_VOICE_BYTES)}) next to the shared model: download or remove them one by one, or a language at a time. ${total} downloaded (${smallMb(total * KOKORO_VOICE_BYTES)}). The voices your pick uses stay while it is picked.`}
		>
			<div className="flex min-w-72 flex-1 flex-col gap-1.5">
				{packs.map((pack) => (
					<PackRow
						key={pack.id}
						pack={pack}
						open={open === pack.id}
						busy={busy}
						onToggle={() => setOpen(open === pack.id ? null : pack.id)}
						onDownload={(ids) => void download(ids)}
						onRemove={(ids) => void remove(ids)}
					/>
				))}
			</div>
		</Row>
	);
}

function PackRow({
	pack,
	open,
	busy,
	onToggle,
	onDownload,
	onRemove,
}: {
	readonly pack: KokoroPack;
	readonly open: boolean;
	readonly busy: boolean;
	readonly onToggle: () => void;
	readonly onDownload: (ids: readonly string[]) => void;
	readonly onRemove: (ids: readonly string[]) => void;
}): React.JSX.Element {
	return (
		<div className="ring-1 ring-border">
			<div className="flex items-center gap-2 px-2 py-1 font-mono text-[11px]">
				<button type="button" onClick={onToggle} aria-expanded={open} className="min-w-0 flex-1 truncate text-left text-text hover:text-red-hot">
					{open ? "▾" : "▸"} {pack.label} · {pack.downloaded} of {pack.voices.length} · {smallMb(pack.downloaded * KOKORO_VOICE_BYTES)}
				</button>
				<Button disabled={busy || pack.missing.length === 0} title={`Download the ${pack.missing.length} ${pack.label} voices not here yet (${smallMb(pack.missing.length * KOKORO_VOICE_BYTES)})`} onClick={() => onDownload(pack.missing)}>
					Download all
				</Button>
				<Button tone="danger" disabled={busy || pack.removable.length === 0} title={`Remove the ${pack.removable.length} ${pack.label} voices your pick does not use`} onClick={() => onRemove(pack.removable)}>
					Remove all
				</Button>
			</div>
			{open ? (
				<ul className="border-t border-border">
					{pack.voices.map((v) => (
						<li key={v.id} className="flex items-center gap-2 px-2 py-0.5 font-mono text-[11px] text-muted">
							<span className="min-w-0 flex-1 truncate">
								<span className={v.downloaded ? "text-text" : ""}>{v.name}</span> · {v.gender} · grade {v.grade}
								{v.inUse ? " · in use" : ""}
							</span>
							<span className="tabular-nums">{v.downloaded ? smallMb(KOKORO_VOICE_BYTES) : "—"}</span>
							{v.downloaded ? (
								<button type="button" disabled={busy || v.inUse} title={v.inUse ? "Your pick uses this voice: pick another first" : `Remove ${v.name}`} onClick={() => onRemove([v.id])} className="w-16 text-right hover:text-red disabled:opacity-40">
									Remove
								</button>
							) : (
								<button type="button" disabled={busy} title={`Download ${v.name} (${smallMb(KOKORO_VOICE_BYTES)})`} onClick={() => onDownload([v.id])} className="w-16 text-right hover:text-text disabled:opacity-40">
									Download
								</button>
							)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}
