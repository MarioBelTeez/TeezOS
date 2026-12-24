import { useEffect, useRef } from "react";
import { Headphones, X } from "lucide-react";
import { useVoice, type TalkPhase } from "../state/voice.ts";
import { talkLevel } from "../voice/controller.ts";
import { useKokoroIntro } from "../voice/kokoro-intro.ts";

/**
 * Talk mode's state above the composer: what TeezOS is doing (listening,
 * thinking, speaking…), a level meter, the last problem, and the way out.
 */

const LABEL: Record<TalkPhase, string> = {
	starting: "Starting the microphone…",
	listening: "Listening — just talk",
	hearing: "Hearing you…",
	transcribing: "Transcribing…",
	thinking: "Thinking…",
	speaking: "Speaking — talk to interrupt",
	asking: "Waiting for your answer: allow or deny?",
};

const BARS = 12;

/** Bars that follow the level, drawn straight to the DOM so React does not re-render 60 times a second. */
function Meter(): React.JSX.Element {
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let frame = 0;
		const draw = (): void => {
			const level = talkLevel();
			const bars = box.current?.children;
			if (bars) {
				for (let i = 0; i < bars.length; i++) {
					const bar = bars[i] as HTMLElement;
					// A little wave so a steady level still looks alive.
					const shape = 0.55 + 0.45 * Math.sin(i * 1.3 + performance.now() / 180);
					bar.style.transform = `scaleY(${Math.max(0.08, Math.min(1, level * shape * 1.4))})`;
				}
			}
			frame = requestAnimationFrame(draw);
		};
		frame = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(frame);
	}, []);
	return (
		<div ref={box} className="flex h-4 items-center gap-[2px]" aria-hidden>
			{Array.from({ length: BARS }, (_, i) => (
				<span key={i} className="h-4 w-[3px] origin-center bg-red-hot transition-transform duration-75" style={{ transform: "scaleY(0.08)" }} />
			))}
		</div>
	);
}

export function TalkStrip({ chatId }: { readonly chatId: string }): React.JSX.Element | null {
	const talk = useVoice((s) => (s.talk?.chatId === chatId ? s.talk : null));
	const message = useVoice((s) => s.message);
	// Kokoro's first download: how far it is, so the system voice meanwhile is explained.
	const download = useKokoroIntro((s) => s.progress);
	if (!talk) {
		// A reason Talk could not start (no microphone) stays until dismissed.
		return null;
	}
	return (
		<div className="mb-2 flex items-center gap-3 bg-surface px-3 py-1.5 font-mono text-[length:var(--chat-meta)] ring-1 ring-red/50" role="status" aria-live="polite">
			<Headphones size={13} className="shrink-0 text-red-hot" />
			<Meter />
			<span className="text-text">{LABEL[talk.phase]}</span>
			{download ? (
				<span className="min-w-0 truncate text-muted">
					Kokoro voice downloading · {download.total > 0 ? Math.min(100, Math.round((download.received / download.total) * 100)) : 0}% (system voice until then)
				</span>
			) : message ? (
				<span className="min-w-0 truncate text-red">{message}</span>
			) : null}
			<div className="flex-1" />
			<span className="text-muted">Esc to leave</span>
			<button type="button" title="Leave Talk mode (Esc)" onClick={() => useVoice.getState().stopTalk()} className="text-muted hover:text-text">
				<X size={12} />
			</button>
		</div>
	);
}
