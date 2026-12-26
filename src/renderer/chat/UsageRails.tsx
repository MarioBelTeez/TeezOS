import { usePanelWindow } from "../shell/panel-window.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { UsageWindow } from "../../shared/usage.ts";
import { useUsage } from "../state/usage.ts";
import type { Chat } from "../state/chats.ts";
import {
	barHeight,
	barTitle,
	barTone,
	contextSummary,
	formatCountdown,
	formatPct,
	formatResetAt,
	formatResetsIn,
	railLayout,
	usageColumns,
	usagePlacement,
	type BarTone,
	type ContextSummary,
	type UsageColumn,
	type UsagePlacement,
} from "./usage-rails.ts";
import { AgentMark } from "./AgentMark.tsx";

/**
 * The empty space right of the composer on a wide window: one panel with two
 * vertical bars per AI (5-hour and week, % used), then this chat's context.
 * It never scrolls; when there is no room beside the composer, `InlineUsage`
 * puts the same figures in one compact line inside the composer's bar, and
 * only a chat too narrow for that gets `UsageStrip`, a line under it (see
 * `usagePlacement`). `Meter` below is the horizontal bar the Feed view still uses.
 */

export type RailLayout = { readonly width: number; readonly gap: number; readonly composerWidth: number };
type Layout = RailLayout;

/** How the empty space measures up, kept in step with the window by a ResizeObserver. */
export function useRailLayout(row: React.RefObject<HTMLElement | null>, composer: React.RefObject<HTMLElement | null>): Layout | null {
	const [layout, setLayout] = useState<Layout | null>(null);
	const win = usePanelWindow();
	useEffect(() => {
		const rowElement = row.current;
		const composerElement = composer.current;
		if (!rowElement || !composerElement) return;
		const measure = (): void => {
			const style = getComputedStyle(rowElement);
			const rowWidth = rowElement.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const composerWidth = composerElement.offsetWidth;
			const fit = railLayout(rowWidth, composerWidth);
			setLayout((previous) => {
				if (!fit) return null;
				if (previous && previous.width === fit.width && previous.gap === fit.gap && previous.composerWidth === composerWidth) return previous;
				return { ...fit, composerWidth };
			});
		};
		const observer = new win.ResizeObserver(measure);
		observer.observe(rowElement);
		observer.observe(composerElement);
		measure();
		return () => observer.disconnect();
	}, [row, composer, win]);
	return layout;
}

/** The time now, moved on every half minute so "resets in" counts down. */
export function useNow(active: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, [active]);
	return now;
}

const FILL: Readonly<Record<BarTone, string>> = {
	normal: "bg-red",
	warn: "bg-amber",
	hot: "bg-red-hot shadow-[0_0_10px_var(--color-glow)]",
};

const FIGURE: Readonly<Record<BarTone, string>> = {
	normal: "text-text",
	warn: "text-amber",
	hot: "glow-text text-red-hot",
};

export function Meter({ label, window, now, size = "main" }: { readonly label: string; readonly window: UsageWindow; readonly now: number; readonly size?: "main" | "share" }): React.JSX.Element {
	const tone = barTone(window.pct);
	const resets = formatResetsIn(window.resetsAt, now);
	return (
		<div title={size === "share" && resets ? `${label}: ${formatPct(window.pct)} used, ${resets}` : undefined}>
			<div className="flex items-baseline justify-between gap-2 font-condensed text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
				<span>{label}</span>
				<span className={`font-mono tracking-normal ${size === "main" ? "text-[13px]" : "text-[11px]"} ${FIGURE[tone]}`}>{formatPct(window.pct)}</span>
			</div>
			<div
				className={`mt-1 overflow-hidden bg-border/80 ${size === "main" ? "h-1.5" : "h-1"}`}
				role="meter"
				aria-label={`${label} used`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(window.pct)}
			>
				<div className={`h-full transition-[width] duration-500 ${FILL[tone]}`} style={{ width: `${window.pct}%` }} />
			</div>
			{/* The model's share resets with the week shown above it; its line would only repeat that. */}
			{size === "main" ? (
				<p className="mt-1 truncate font-mono text-[10.5px] text-muted">
					{formatPct(window.pct)} used{resets ? ` · ${resets}` : ""}
				</p>
			) : null}
		</div>
	);
}

/** One vertical track, filled from the bottom; empty with "––" when the window is not reported. */
function VBar({ pct, title, label }: { readonly pct: number | null; readonly title: string; readonly label: string }): React.JSX.Element {
	const tone = pct === null ? "normal" : barTone(pct);
	return (
		<div className="flex flex-col items-center gap-1" title={title}>
			<span className={`font-mono text-[10.5px] leading-none ${pct === null ? "text-muted" : FIGURE[tone]}`}>{pct === null ? "––" : formatPct(pct)}</span>
			<div
				className="relative h-12 w-2 overflow-hidden bg-border/80"
				role="meter"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={pct === null ? undefined : Math.round(pct)}
			>
				{pct === null ? null : <div className={`absolute inset-x-0 bottom-0 transition-[height] duration-500 ${FILL[tone]}`} style={{ height: `${barHeight(pct)}%` }} />}
			</div>
		</div>
	);
}

function AgentColumn({ column, now }: { readonly column: UsageColumn; readonly now: number }): React.JSX.Element {
	const empty = column.bars.every((b) => b.window === null);
	const tooltip = [column.name, ...column.bars.map((b) => barTitle(column.name, b, now)), ...column.extra].join("\n");
	return (
		<div className={`flex flex-col items-center gap-1.5 transition-opacity ${empty ? "opacity-45" : column.active ? "" : "opacity-60"}`} title={tooltip}>
			<div className="flex gap-1.5">
				{column.bars.map((bar) => (
					<VBar key={bar.label} pct={bar.window?.pct ?? null} title={barTitle(column.name, bar, now)} label={`${column.name} ${bar.label} used`} />
				))}
			</div>
			<span className={column.active ? "text-text" : "text-muted"}>
				<AgentMark agent={column.agent} />
			</span>
		</div>
	);
}

function ContextColumn({ summary, running, onCompact }: { readonly summary: ContextSummary | null; readonly running: boolean; readonly onCompact: () => void }): React.JSX.Element {
	const reported = summary?.kind === "claude" ? summary : null;
	const title = reported ? `Context: ${reported.used} / ${reported.window} tokens · ${reported.cost} · ${reported.turns}` : summary?.kind === "unreported" ? "Context: not reported by this AI" : "Context: shows after the first answer";
	return (
		<div className={`flex flex-col items-center gap-1.5 ${reported ? "" : "opacity-45"}`} title={title}>
			<VBar pct={reported ? reported.pct : null} title={title} label="Context used" />
			{/* From 80 % the label becomes the Compact button, in the same row, so the panel never grows taller. */}
			{reported?.canCompact ? (
				<button
					type="button"
					disabled={running}
					title={running ? "Wait for the turn to finish" : "Summarize the conversation so far to free up context"}
					onClick={onCompact}
					className="cut-corner bg-surface px-1.5 font-condensed text-[10px] font-semibold uppercase leading-[14px] tracking-wider text-muted ring-1 ring-border enabled:hover:text-text enabled:hover:ring-red/50 disabled:opacity-40"
				>
					Compact
				</button>
			) : (
				<span className="font-condensed text-[10px] font-semibold uppercase leading-[14px] tracking-[0.14em] text-muted">ctx</span>
			)}
		</div>
	);
}

/** The usage figures both layouts share: one column per AI and this chat's context. */
function useUsageFigures(chat: Chat | null): { readonly columns: readonly UsageColumn[]; readonly summary: ContextSummary | null } {
	const usage = useUsage((s) => s.usage);
	const agyUsage = useUsage((s) => s.agyUsage);
	const codexUsage = useUsage((s) => s.codexUsage);
	const agent = chat?.agent ?? "claude";
	const model = chat?.model ?? "";
	const columns = useMemo(() => usageColumns(usage, agyUsage, agent, model, codexUsage), [usage, agyUsage, agent, model, codexUsage]);
	const context = chat?.context ?? null;
	const cost = chat?.totalCostUsd ?? 0;
	const turns = chat?.turns ?? 0;
	const summary = useMemo(() => (chat ? contextSummary(agent, context, cost, turns) : null), [chat, agent, context, cost, turns]);
	return { columns, summary };
}

/** The panel right of the composer; only rendered when `layout` says there is room. */
export function UsageRails({
	layout,
	chat,
	onCompact,
}: {
	readonly layout: RailLayout;
	readonly chat: Chat | null;
	readonly onCompact: () => void;
}): React.JSX.Element {
	const now = useNow(true);
	const { columns, summary } = useUsageFigures(chat);

	return (
		<aside
			className="absolute top-3 flex items-start gap-3 whitespace-nowrap font-mono"
			style={{ left: `calc(50% + ${layout.composerWidth / 2 + layout.gap}px)`, maxWidth: layout.width }}
			aria-label="Plan usage and context"
		>
			{columns.map((column) => (
				<AgentColumn key={column.agent} column={column} now={now} />
			))}
			<div className="w-px self-stretch bg-border/60" />
			<ContextColumn summary={summary} running={chat?.running ?? false} onCompact={onCompact} />
		</aside>
	);
}

const shortLabel = (label: string): string => (/5-hour/.test(label) ? "5h" : "wk");

/**
 * The panel left of the composer, mirroring the bars on the right: when each
 * AI's 5-hour window and week reset, as a countdown and a clock time. AIs that
 * report nothing are left out. Only rendered when `layout` says there is room.
 */
export function ResetTimes({ layout, chat }: { readonly layout: RailLayout; readonly chat: Chat | null }): React.JSX.Element | null {
	const now = useNow(true);
	const { columns } = useUsageFigures(chat);
	const shown = columns.filter((c) => c.bars.some((b) => b.window?.resetsAt != null));
	if (shown.length === 0) return null;
	return (
		<aside
			className="absolute top-3 flex flex-col items-end gap-2 whitespace-nowrap font-mono text-[10.5px] text-muted"
			style={{ right: `calc(50% + ${layout.composerWidth / 2 + layout.gap}px)`, maxWidth: layout.width }}
			aria-label="Plan reset times"
		>
			{shown.map((column) => (
				<div key={column.agent} className={`flex items-start gap-2 ${column.active ? "" : "opacity-60"}`}>
					<div className="grid grid-cols-[auto_auto_auto] items-baseline gap-x-2 gap-y-0.5 text-right">
						{column.bars.map((bar) => {
							const countdown = column.active ? formatCountdown(bar.window?.resetsAt ?? null, now) : null;
							const at = formatResetAt(bar.window?.resetsAt ?? null, now);
							return (
								<div key={bar.label} className="contents" title={barTitle(column.name, bar, now)}>
									<span className="font-condensed text-[10px] font-semibold uppercase tracking-wider">{shortLabel(bar.label)}</span>
									<span className={column.active ? "text-text" : ""}>{countdown ?? "––"}</span>
									<span>{at ?? ""}</span>
								</div>
							);
						})}
					</div>
					<span className={`mt-0.5 ${column.active ? "text-text" : "text-muted"}`}>
						<AgentMark agent={column.agent} />
					</span>
				</div>
			))}
		</aside>
	);
}

/** A short horizontal bar for the strip; empty when the window is not reported. */
function MiniBar({ pct, title }: { readonly pct: number | null; readonly title: string }): React.JSX.Element {
	const tone = pct === null ? "normal" : barTone(pct);
	return (
		<span className="inline-flex items-center gap-1" title={title}>
			<span className="relative h-1 w-6 overflow-hidden bg-border/80" role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === null ? undefined : Math.round(pct)}>
				{pct === null ? null : <span className={`absolute inset-y-0 left-0 ${FILL[tone]}`} style={{ width: `${barHeight(pct)}%` }} />}
			</span>
			<span className={pct === null ? "text-muted" : FIGURE[tone]}>{pct === null ? "––" : formatPct(pct)}</span>
		</span>
	);
}

const columnTitle = (column: UsageColumn, now: number): string => [column.name, ...column.bars.map((b) => barTitle(column.name, b, now)), ...column.extra].join("\n");

function CompactButton({ running, onCompact }: { readonly running: boolean; readonly onCompact: () => void }): React.JSX.Element {
	return (
		<button
			type="button"
			disabled={running}
			onClick={onCompact}
			title={running ? "Wait for the turn to finish" : "Summarize the conversation so far to free up context"}
			className="ml-1 cut-corner bg-surface px-1.5 font-condensed text-[10px] font-semibold uppercase leading-[14px] tracking-wider text-muted ring-1 ring-border enabled:hover:text-text enabled:hover:ring-red/50 disabled:opacity-40"
		>
			Compact
		</button>
	);
}

/** One compact line of figures: each AI's mark with its 5-hour and week bars, then the context. Reset times are in the tooltips. */
function InlineLine({
	ref,
	columns,
	summary,
	visible,
	running,
	onCompact,
	now,
}: {
	readonly ref: React.Ref<HTMLDivElement>;
	readonly columns: readonly UsageColumn[];
	readonly summary: ContextSummary | null;
	readonly visible: boolean;
	readonly running: boolean;
	readonly onCompact: () => void;
	readonly now: number;
}): React.JSX.Element {
	const reported = summary?.kind === "claude" ? summary : null;
	const empty = columns.length === 0 && !reported;
	return (
		<div
			ref={ref}
			aria-hidden={!visible}
			aria-label={visible ? "Plan usage and context" : undefined}
			// Always laid out, so its width can be measured; shown only when it fits.
			className={`absolute top-1/2 right-3 flex w-max -translate-y-1/2 items-center gap-3 whitespace-nowrap font-mono text-[10.5px] text-muted ${visible && !empty ? "" : "pointer-events-none invisible"} ${empty ? "hidden" : ""}`}
		>
			{columns.map((column) => (
				<span key={column.agent} className={`inline-flex items-center gap-1.5 ${column.active ? "" : "opacity-60"}`} title={columnTitle(column, now)}>
					<span className={column.active ? "text-text" : "text-muted"}>
						<AgentMark agent={column.agent} />
					</span>
					{column.bars.map((bar) => (
						<span key={bar.label} className="inline-flex items-center gap-1">
							<span className="font-condensed text-[10px] font-semibold uppercase tracking-wider">{shortLabel(bar.label)}</span>
							<MiniBar pct={bar.window?.pct ?? null} title={barTitle(column.name, bar, now)} />
						</span>
					))}
				</span>
			))}
			{reported ? (
				<span className="inline-flex items-center gap-1 border-l border-border/60 pl-3" title={`Context: ${reported.used} / ${reported.window} tokens · ${reported.cost} · ${reported.turns}`}>
					<span className="font-condensed text-[10px] font-semibold uppercase tracking-wider">ctx</span>
					<MiniBar pct={reported.pct} title={`Context ${reported.used} / ${reported.window}`} />
					{reported.canCompact ? <CompactButton running={running} onCompact={onCompact} /> : null}
				</span>
			) : null}
		</div>
	);
}

/**
 * The gap in the composer's bar between the pickers and the buttons, holding
 * the plan limits when they fit there: every AI that reports, else only this
 * chat's. Both lines are laid out (invisibly) so their widths can be measured
 * against the gap as the window resizes; `onPlacement` tells the composer
 * whether it still needs the strip underneath.
 */
export function InlineUsage({
	chat,
	onCompact,
	onPlacement,
}: {
	readonly chat: Chat | null;
	readonly onCompact: () => void;
	readonly onPlacement: (placement: UsagePlacement) => void;
}): React.JSX.Element {
	const now = useNow(true);
	const { columns, summary } = useUsageFigures(chat);
	const shown = useMemo(() => columns.filter((c) => c.bars.some((b) => b.window !== null)), [columns]);
	const activeOnly = useMemo(() => shown.filter((c) => c.active), [shown]);
	const space = useRef<HTMLDivElement>(null);
	const win = usePanelWindow();
	const full = useRef<HTMLDivElement>(null);
	const active = useRef<HTMLDivElement>(null);
	const [placement, setPlacement] = useState<UsagePlacement>("strip");

	// Before paint, so a window that has room never flashes the strip first.
	useLayoutEffect(() => {
		const spaceElement = space.current;
		if (!spaceElement) return;
		const measure = (): void => {
			const next = usagePlacement(false, spaceElement.clientWidth, full.current?.offsetWidth ?? 0, active.current?.offsetWidth ?? 0);
			setPlacement((previous) => (previous === next ? previous : next));
		};
		const observer = new win.ResizeObserver(measure);
		for (const element of [spaceElement, full.current, active.current]) if (element) observer.observe(element);
		measure();
		return () => observer.disconnect();
	}, [win]);

	// Also before paint: the composer drops (or brings back) the strip in the same frame.
	useLayoutEffect(() => onPlacement(placement), [placement, onPlacement]);

	const running = chat?.running ?? false;
	return (
		<div ref={space} className="relative min-w-0 flex-1 self-stretch">
			<InlineLine ref={full} columns={shown} summary={summary} visible={placement === "inline"} running={running} onCompact={onCompact} now={now} />
			<InlineLine ref={active} columns={activeOnly} summary={summary} visible={placement === "inline-active"} running={running} onCompact={onCompact} now={now} />
		</div>
	);
}

/**
 * The same figures as one line under the composer, only for a chat too
 * narrow to hold them in the composer's bar. One line, never wrapping: what
 * does not fit is cut, and the reset countdown is shown for this chat's AI only
 * (every one is in the tooltips). AIs that report nothing are left out;
 * Compact shows from 80 % context, as in the panel.
 */
export function UsageStrip({ chat, onCompact }: { readonly chat: Chat | null; readonly onCompact: () => void }): React.JSX.Element | null {
	const now = useNow(true);
	const { columns, summary } = useUsageFigures(chat);
	const shown = columns.filter((c) => c.bars.some((b) => b.window !== null));
	const reported = summary?.kind === "claude" ? summary : null;
	if (shown.length === 0 && !reported) return null;
	return (
		<div className="mt-1 flex items-center gap-x-3 overflow-hidden whitespace-nowrap font-mono text-[10.5px] text-muted" aria-label="Plan usage and context">
			{shown.map((column) => (
				<span
					key={column.agent}
					className={`inline-flex items-center gap-2 ${column.active ? "" : "opacity-60"}`}
					title={[column.name, ...column.bars.map((b) => barTitle(column.name, b, now)), ...column.extra].join("\n")}
				>
					<span className={column.active ? "text-text" : "text-muted"}>
						<AgentMark agent={column.agent} />
					</span>
					{column.bars.map((bar) => {
						const countdown = formatCountdown(bar.window?.resetsAt ?? null, now);
						return (
							<span key={bar.label} className="inline-flex items-center gap-1">
								<span className="font-condensed text-[10px] font-semibold uppercase tracking-wider">{shortLabel(bar.label)}</span>
								<MiniBar pct={bar.window?.pct ?? null} title={barTitle(column.name, bar, now)} />
								{countdown ? <span className="opacity-70">↻{countdown}</span> : null}
							</span>
						);
					})}
				</span>
			))}
			{reported ? (
				<span className="inline-flex items-center gap-1" title={`Context: ${reported.used} / ${reported.window} tokens · ${reported.cost} · ${reported.turns}`}>
					<span className="font-condensed text-[10px] font-semibold uppercase tracking-wider">ctx</span>
					<MiniBar pct={reported.pct} title={`Context ${reported.used} / ${reported.window}`} />
					{reported.canCompact ? <CompactButton running={chat?.running ?? false} onCompact={onCompact} /> : null}
				</span>
			) : null}
		</div>
	);
}
