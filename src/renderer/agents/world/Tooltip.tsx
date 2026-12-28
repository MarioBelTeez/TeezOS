import { effortName } from "../../../shared/effort.ts";
import { useModelLabel } from "../../state/agents.ts";
import { KIND_LABEL, elapsedOf, formatElapsed } from "../AgentCard.tsx";
import type { Member } from "./members.ts";
import { currentStep, statusColor, statusText } from "./NameTag.tsx";
import type { Fit } from "./scale.ts";

/**
 * What a character is busy with, next to it while the pointer or the keyboard
 * is on it. Only for the eye: the button it belongs to reads out the same.
 */

const WIDTH = 240;
const GAP = 8;
/** Room it needs above a head: its tallest. */
const TALLEST = 150;

/** Above the head when there is room, else at whichever side has some, else under the name; never past the stage's edges. */
export function placeTooltip(
	box: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number },
	stage: { readonly width: number; readonly height: number },
): React.CSSProperties {
	const width = Math.min(WIDTH, stage.width);
	const middle = Math.min(stage.width - width, Math.max(0, (box.left + box.right - width) / 2));
	if (box.top >= TALLEST) return { width, left: middle, bottom: stage.height - box.top + GAP };
	const top = Math.max(0, box.top);
	if (box.right + GAP + width <= stage.width) return { width, left: box.right + GAP, top };
	if (box.left - GAP - width >= 0) return { width, left: box.left - GAP - width, top };
	return { width, left: middle, top: box.bottom + GAP };
}

export function Tooltip({
	member,
	startedBy,
	asks,
	now,
	fit,
	width,
}: {
	readonly member: Member;
	readonly startedBy: string | null;
	readonly asks: boolean;
	readonly now: number;
	readonly fit: Fit;
	readonly width: number;
}): React.JSX.Element | null {
	const { node, title, leads } = member;
	const kind = KIND_LABEL[node.kind];
	const model = useModelLabel(node.model) || kind;
	const spot = fit.arrangement.spots.get(member.id);
	if (!spot) return null;
	const { unit, labels, up } = fit;
	const half = (leads ? labels.rootWidth : labels.width) / 2;
	const box = {
		left: spot.x * unit - half,
		right: spot.x * unit + half,
		top: (spot.y - (leads ? up.root : up.agent)) * unit,
		bottom: spot.y * unit + (leads ? labels.rootHeight : labels.height),
	};
	const step = currentStep(node);
	return (
		<div
			aria-hidden
			className="world-tooltip pointer-events-none absolute z-20 border border-border bg-surface px-3 py-2 text-left shadow-[0_6px_20px_rgb(0_0_0/0.35)]"
			style={placeTooltip(box, { width, height: fit.arrangement.height * unit })}
		>
			<p className="flex items-baseline gap-2">
				<span className="min-w-0 truncate font-display text-[19px] leading-tight tracking-wide text-text">{model}</span>
				<span className="ml-auto shrink-0 font-mono text-[10.5px] tabular-nums text-muted">{formatElapsed(elapsedOf(node, now))}</span>
			</p>
			<p className="font-mono text-[10px] text-muted">
				<span className={statusColor(node, asks)}>{statusText(node, asks)}</span> · {leads ? "Orchestrator" : kind}
				{node.effort ? ` · ${effortName(node.effort)} effort` : ""}
				{startedBy ? ` · started by ${startedBy}` : ""}
			</p>
			<p className="mt-1.5 line-clamp-2 font-condensed text-[13px] font-semibold leading-snug text-text">{title}</p>
			{step ? <p className="mt-0.5 line-clamp-2 font-mono text-[10.5px] leading-snug text-muted [overflow-wrap:anywhere]">{step}</p> : null}
		</div>
	);
}
