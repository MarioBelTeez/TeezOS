import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { DEFAULT_THEME_ID, THEMES } from "../../../shared/themes.ts";
import { useAgentAsks } from "../../state/agent-asks.ts";
import { useAgentLeads } from "../../state/agent-leads.ts";
import { useAgentTree } from "../../state/agent-tree.ts";
import { applyTheme, currentThemeId } from "../../theme.ts";
import { usePace } from "../world/pace.ts";
import { DemoTeam, JOBS } from "./team.ts";

/** The demo's controls. It feeds the stores the Agents view reads, so the view itself does not know it is a demo. */

const TICK_MS = 80;
const SPEEDS = [0.25, 0.5, 1, 2];
const button = "border border-border px-2 py-1 font-condensed text-[12.5px] leading-none text-text transition-colors hover:border-red focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text";

export function DemoBar({ agents = 7, floating }: { readonly agents?: number; /** Over the app rather than below the view. */ readonly floating: boolean }): React.JSX.Element {
	const team = useMemo(() => new DemoTeam(agents), [agents]);
	const [playing, setPlaying] = useState(true);
	const [speed, setSpeed] = useState(1);
	const [count, setCount] = useState(agents);
	const [theme, setTheme] = useState(() => currentThemeId() || DEFAULT_THEME_ID);
	const reduced = usePace((s) => s.reduced) ?? matchMedia("(prefers-reduced-motion: reduce)").matches;

	const publish = useRef(() => {
		useAgentLeads.setState({ leadOf: team.leads });
		useAgentAsks.setState({ asking: team.asking });
		if (useAgentTree.getState().tree !== team.tree) useAgentTree.setState({ tree: team.tree });
	}).current;
	const act = (change: () => void) => () => {
		change();
		publish();
	};

	const rate = playing ? speed : 0;
	useEffect(() => {
		usePace.setState({ rate });
		publish();
		if (rate === 0) return;
		const timer = setInterval(() => team.advance(TICK_MS * rate) && publish(), TICK_MS);
		return () => clearInterval(timer);
	}, [rate, team, publish]);

	const changeCount = (next: number): void => {
		setCount(next);
		team.setCount(next);
		publish();
	};

	return (
		<div
			role="toolbar"
			aria-label="Demo controls"
			className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-border bg-surface px-3 py-2 ${floating ? "fixed bottom-8 left-1/2 z-50 max-w-[96vw] -translate-x-1/2 border shadow-[0_8px_30px_rgb(0_0_0/0.4)]" : "border-t"}`}
		>
			<span className="font-condensed text-[12.5px] text-muted">
				<strong className="font-semibold text-text">Demo</strong> with sample data
			</span>
			<span className="flex gap-1">
				<button type="button" className={button} onClick={() => setPlaying(!playing)}>
					<span className="flex items-center gap-1.5">
						{playing ? <Pause size={12} /> : <Play size={12} />}
						{playing ? "Pause" : "Play"}
					</span>
				</button>
				<button type="button" className={button} onClick={act(() => team.restart())}>
					<span className="flex items-center gap-1.5">
						<RotateCcw size={12} />
						Restart
					</span>
				</button>
			</span>
			<span role="group" aria-label="Speed" className="flex">
				{SPEEDS.map((value) => (
					<button key={value} type="button" aria-pressed={speed === value} className={`${button} -ml-px tabular-nums ${speed === value ? "bg-red text-on-red" : ""}`} onClick={() => setSpeed(value)}>
						{value}×
					</button>
				))}
			</span>
			<label className="flex items-center gap-2 font-condensed text-[12.5px] text-text">
				Agents
				<input type="range" min={1} max={JOBS.length} value={count} onChange={(event) => changeCount(Number(event.target.value))} className="w-28 accent-red" />
				<span className="w-4 tabular-nums">{count}</span>
			</label>
			<span className="flex gap-1">
				<button type="button" className={button} onClick={act(() => team.failOne())}>
					Fail one
				</button>
				<button type="button" className={button} onClick={act(() => team.cancelOne())}>
					Cancel one
				</button>
				<button type="button" className={button} onClick={act(() => team.finishAll())}>
					Finish all
				</button>
			</span>
			<label className="flex items-center gap-2 font-condensed text-[12.5px] text-text">
				Theme
				<select
					value={theme}
					onChange={(event) => setTheme(applyTheme(event.target.value))}
					className="border border-border bg-surface px-1.5 py-1 font-condensed text-[12.5px] leading-none text-text focus-visible:outline-2 focus-visible:outline-text"
				>
					{THEMES.map(({ id, name }) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</label>
			<label className="flex items-center gap-1.5 font-condensed text-[12.5px] text-text">
				<input type="checkbox" checked={reduced} onChange={(event) => usePace.setState({ reduced: event.target.checked })} className="accent-red" />
				Reduced motion
			</label>
		</div>
	);
}
