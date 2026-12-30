import { useState } from "react";
import { Check, Play } from "lucide-react";
import { DEFAULT_STARTUP, STARTUP_ANIMATIONS, type StartupAnimationId, type StartupAnimationInfo } from "../../../shared/startup-experience.ts";
import genesis from "../../assets/startup/genesis.jpg";
import mochi from "../../assets/startup/mochi.jpg";
import reactor from "../../assets/startup/reactor.jpg";
import overdrive from "../../assets/startup/overdrive.jpg";
import resonance from "../../assets/startup/resonance.jpg";
import singularity from "../../assets/startup/singularity.jpg";
import { useSettings } from "../../state/settings.ts";
import { NumberField, Row, Section, Toggle } from "./controls.tsx";

/** A frame of each animation, drawn by the animation itself (scripts/startup-lab.mjs). */
const FRAMES: Readonly<Record<StartupAnimationId, string>> = { genesis, reactor, singularity, mochi, resonance, overdrive };

const lessMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The animation TeezOS opens with: on or off, which one, and its sound. */
export function StartupSection(): React.JSX.Element {
	const startup = useSettings((s) => s.settings?.startup ?? DEFAULT_STARTUP);
	const setStartup = useSettings((s) => s.setStartup);
	const [playing, setPlaying] = useState(false);

	const preview = (id: StartupAnimationId): void => {
		if (playing) return;
		setPlaying(true);
		void window.teez.startup.preview(id).finally(() => setPlaying(false));
	};

	return (
		<Section title="Startup Experience">
			<Row
				label="Play startup animation"
				hint={lessMotion() ? "Your system asks for less motion, so the logo shows without moving." : "Full screen while TeezOS loads behind it. Escape, Space, Enter or a click skips it."}
			>
				<Toggle value={startup.play} label="Play startup animation" onChange={(play) => setStartup({ play })} />
			</Row>
			<div role="radiogroup" aria-label="Startup animation" className={`grid max-w-3xl grid-cols-2 gap-3 py-3 transition-opacity lg:grid-cols-3 ${startup.play ? "" : "opacity-50"}`}>
				{STARTUP_ANIMATIONS.map((animation) => (
					<AnimationCard
						key={animation.id}
						animation={animation}
						selected={animation.id === startup.animation}
						busy={playing}
						onPick={() => setStartup({ animation: animation.id })}
						onPreview={() => preview(animation.id)}
					/>
				))}
			</div>
			<Row label="Animation sound">
				<Toggle value={startup.sound} label="Animation sound" onChange={(sound) => setStartup({ sound })} />
			</Row>
			<Row label="Animation volume">
				<NumberField value={startup.volume} min={0} max={100} step={1} unit="%" label="Animation volume" onChange={(volume) => setStartup({ volume })} />
			</Row>
		</Section>
	);
}

function AnimationCard({
	animation,
	selected,
	busy,
	onPick,
	onPreview,
}: {
	readonly animation: StartupAnimationInfo;
	readonly selected: boolean;
	readonly busy: boolean;
	readonly onPick: () => void;
	readonly onPreview: () => void;
}): React.JSX.Element {
	return (
		// Inset, like the theme cards: cut-corner clips the card, which would hide an outer ring.
		<div className={`cut-corner relative flex flex-col bg-surface p-[2px] transition-shadow ${selected ? "shadow-[inset_0_0_0_2px_var(--color-red-hot)]" : "shadow-[inset_0_0_0_1px_var(--color-border)] hover:shadow-[inset_0_0_0_1px_var(--color-red)]"}`}>
			<button type="button" role="radio" aria-checked={selected} aria-label={animation.name} onClick={onPick} className="flex flex-1 flex-col text-left">
				<img src={FRAMES[animation.id]} alt="" draggable={false} className="aspect-video w-full object-cover" />
				<span className="flex flex-1 flex-col gap-1 px-3 pt-2.5">
					<span className="flex items-center gap-2 font-condensed text-[14px] font-semibold uppercase tracking-wider text-text">
						{animation.name}
						{selected ? <Check size={13} strokeWidth={3} className="text-red-hot" aria-hidden /> : null}
						<span className="ml-auto font-mono text-[10px] font-normal normal-case tracking-normal text-muted">{animation.duration} s</span>
					</span>
					<span className="font-mono text-[10px] leading-relaxed text-muted">{animation.description}</span>
				</span>
			</button>
			<div className="px-3 pb-3 pt-2.5">
				<button
					type="button"
					disabled={busy}
					aria-label={`Preview ${animation.name}`}
					onClick={onPreview}
					className="flex items-center gap-1.5 bg-surface-2 px-2.5 py-1 font-condensed text-[11px] uppercase tracking-wider text-text ring-1 ring-border transition-shadow hover:ring-red/60 disabled:opacity-40"
				>
					<Play size={11} aria-hidden /> Preview
				</button>
			</div>
		</div>
	);
}
