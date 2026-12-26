import { DEFAULT_CHARACTERS } from "../../../shared/agent-characters.ts";
import { useSettings } from "../../state/settings.ts";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { THEME_EVENT } from "../../theme.ts";
import { usePanelWindow } from "../../shell/panel-window.ts";
import { useInView } from "../use-panel.ts";
import { Engine, type Look } from "./engine.ts";
import type { Spots } from "./layout.ts";
import type { Member } from "./members.ts";
import { NameTag } from "./NameTag.tsx";
import { BLEED } from "./renderer.ts";
import { fitRow, fitTeam, type Fit } from "./scale.ts";
import { Tooltip } from "./Tooltip.tsx";

/**
 * One stage of the live map: canvases with the characters, and between them a
 * button for each one with its name. The canvases are only pictures (screen
 * readers skip them); everything there is to know or do is in the page. React
 * renders when an agent does something, never for a frame.
 */

/** The room for a stage, in CSS pixels: as high as it may be, and as high as it always is. */
export type Panel = { readonly width: number; readonly height: number; readonly least: number; readonly ratio: number };

type StageProps = {
	readonly members: readonly Member[];
	readonly hidden: number;
	/** A chat with its agents around it, or chats side by side. */
	readonly shape: "team" | "row";
	readonly label: string;
	readonly panel: Panel;
	readonly asking: ReadonlySet<string>;
	/** Who was there at the look before this stage appeared; null when the map itself has only just opened. */
	readonly start: readonly Member[] | null;
	readonly known: (id: string) => boolean;
	readonly onScreen: boolean;
	readonly still: boolean;
	readonly now: number;
	readonly selected: string | null;
	readonly onSelect: (id: string) => void;
};

/** Where everyone goes, worked out again only when someone comes or goes or the panel changes. */
function useFit(members: readonly Member[], shape: StageProps["shape"], { width, height, least, ratio }: Panel): Fit {
	const last = useRef<Fit | null>(null);
	const who = members.map(({ id, parentId }) => `${id} ${parentId ?? ""}`).join("\n");
	const fit = useMemo(() => {
		if (shape === "row") return fitRow(members.map((member) => member.id), width, ratio);
		return fitTeam(members, width, height, least, ratio, last.current);
		// `who` stands for the members: their steps and states move nobody.
	}, [who, shape, width, height, least, ratio]);
	useLayoutEffect(() => {
		last.current = fit;
	}, [fit]);
	return fit;
}

export function WorldStage({ members, hidden, shape, label, panel, asking, start, known, onScreen, still, now, selected, onSelect }: StageProps): React.JSX.Element {
	const fit = useFit(members, shape, panel);
	const { arrangement, unit, labels } = fit;
	const win = usePanelWindow();
	const stage = useRef<HTMLDivElement>(null);
	const behind = useRef<HTMLCanvasElement>(null);
	const front = useRef<HTMLCanvasElement>(null);
	const engine = useRef<Engine | null>(null);
	const awake = useInView(stage, true) && onScreen;

	useLayoutEffect(() => {
		if (!behind.current || !front.current) return;
		const created = new Engine(behind.current, front.current, win);
		engine.current = created;
		const repaint = (): void => created.repaint();
		window.addEventListener(THEME_EVENT, repaint);
		return () => {
			window.removeEventListener(THEME_EVENT, repaint);
			created.dispose();
			engine.current = null;
		};
	}, [win]);
	useLayoutEffect(() => engine.current?.setReduced(still), [still, win]);
	useLayoutEffect(() => engine.current?.setAwake(awake), [awake, win]);
	useLayoutEffect(() => engine.current?.setSelected(selected), [selected, win]);

	const first = useRef(start);
	const characters = useSettings(s => s.settings?.modules.agents.characters ?? DEFAULT_CHARACTERS);
	const look = useMemo((): Look => ({ members, arrangement, asking, known, characters }), [members, arrangement, asking, known, characters]);
	useLayoutEffect(() => {
		if (engine.current?.isNew && first.current) engine.current.show({ ...look, members: first.current });
		// Moved to another window later, the stage simply goes on there.
		first.current = null;
		engine.current?.show(look);
	}, [look, win]);

	// The canvas has to start on a whole screen pixel, which a panel's edge at 150 % may not.
	const [nudge, setNudge] = useState({ x: 0, y: 0 });
	useLayoutEffect(() => {
		const box = stage.current?.getBoundingClientRect();
		if (!box) return;
		const off = (at: number): number => Math.round(at * panel.ratio) / panel.ratio - at;
		const next = { x: off(box.left), y: off(box.top) };
		setNudge((old) => (Math.abs(old.x - next.x) + Math.abs(old.y - next.y) < 0.01 ? old : next));
	}, [panel, arrangement]);

	// Names walk along with their characters, but follow the edge of a panel at once.
	const lastWidth = useRef(arrangement.width);
	const jumps = still || lastWidth.current !== arrangement.width;
	useLayoutEffect(() => {
		lastWidth.current = arrangement.width;
	}, [arrangement.width]);

	const [over, setOver] = useState<string | null>(null);
	const greet = useCallback((id: string | null) => {
		setOver(id);
		if (id) engine.current?.greet(id);
	}, []);
	const pointed = members.find((member) => member.id === over);
	const titles = new Map(members.map((member) => [member.id, member.title]));
	const nameOf = (id: string | null): string | null => (id ? (titles.get(id) ?? null) : null);

	const picture = {
		"aria-hidden": true,
		className: "pointer-events-none absolute [image-rendering:pixelated]",
		style: { left: nudge.x, top: nudge.y - BLEED * unit, width: arrangement.width * unit, height: (arrangement.height + BLEED) * unit },
	};
	return (
		<section aria-label={label}>
			<div ref={stage} className="relative" style={{ width: panel.width, height: arrangement.height * unit }}>
				<canvas ref={behind} {...picture} />
				<ul>
					<AnimatePresence initial={false}>
						{members.map((member) => (
							<Standing key={member.id} spots={arrangement.spots} fit={fit} member={member} jumps={jumps}>
								<NameTag
									member={member}
									startedBy={nameOf(member.parentId)}
									asks={asking.has(member.id)}
									labels={labels}
									bodyHeight={(member.leads ? fit.up.root : fit.up.agent) * unit}
									onSelect={onSelect}
									onPoint={greet}
								/>
							</Standing>
						))}
					</AnimatePresence>
				</ul>
				<canvas ref={front} {...picture} />
				{pointed ? <Tooltip member={pointed} startedBy={nameOf(pointed.parentId)} asks={asking.has(pointed.id)} now={now} fit={fit} width={panel.width} /> : null}
			</div>
			{hidden > 0 ? (
				<p className="mt-2 text-center font-mono text-[10.5px] text-muted">
					{hidden} more {hidden === 1 ? "agent" : "agents"} in the tree
				</p>
			) : null}
		</section>
	);
}

/** Puts a name where its character stands, and keeps it with them as they walk. */
const Standing = memo(function Standing({
	spots,
	fit,
	member,
	jumps,
	children,
}: {
	readonly spots: Spots;
	readonly fit: Fit;
	readonly member: Member;
	readonly jumps: boolean;
	readonly children: React.ReactNode;
}): React.JSX.Element {
	const spot = spots.get(member.id) ?? { x: 0, y: 0 };
	const width = member.leads ? fit.labels.rootWidth : fit.labels.width;
	const up = member.leads ? fit.up.root : fit.up.agent;
	return (
		<motion.li
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: 0.3 }}
			className={`absolute left-0 top-0 ${jumps ? "" : "transition-transform duration-[560ms] ease-[cubic-bezier(0.65,0,0.35,1)]"}`}
			style={{ width, transform: `translate(${spot.x * fit.unit - width / 2}px, ${(spot.y - up) * fit.unit}px)` }}
		>
			{children}
		</motion.li>
	);
});
