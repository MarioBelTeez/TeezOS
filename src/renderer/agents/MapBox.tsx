import { memo } from "react";
import { motion } from "framer-motion";
import { Check, Minus, X } from "lucide-react";
import { useModelLabel } from "../state/agents.ts";
import { KIND_COLOR, KIND_ICON, KIND_LABEL } from "./AgentCard.tsx";
import { labelSize } from "./map-layout.ts";
import type { AgentNode, AgentStatus } from "./tree.ts";

/**
 * One agent on the live map: a box with what it is doing now, and the model
 * it runs on in large letters below. The chat its agents work for is bigger
 * and lit in the accent.
 */

const STATUS: Readonly<Record<AgentStatus, { readonly icon: typeof Check | null; readonly look: string }>> = {
	running: { icon: null, look: "text-red" },
	done: { icon: Check, look: "text-done" },
	failed: { icon: X, look: "text-red" },
	cancelled: { icon: Minus, look: "text-muted" },
};

const BORDER: Readonly<Record<AgentStatus, string>> = {
	running: "border-red/50",
	done: "border-border",
	failed: "border-red/70 border-dashed",
	cancelled: "border-border border-dashed",
};

export const MapBox = memo(function MapBox({
	node,
	title,
	reportsTo,
	x,
	y,
	width,
	height,
	labelHeight,
	compact,
	elapsed,
	still,
	selected,
	onSelect,
}: {
	readonly node: AgentNode;
	readonly title: string;
	/** Who started it; null for the chat itself. */
	readonly reportsTo: string | null;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly labelHeight: number;
	readonly compact: boolean;
	readonly elapsed: string;
	/** The panel is being resized: go straight to the new place instead of gliding behind it. */
	readonly still: boolean;
	readonly selected: boolean;
	readonly onSelect: (id: string) => void;
}): React.JSX.Element {
	const isRoot = reportsTo === null;
	const kind = KIND_LABEL[node.kind];
	const model = useModelLabel(node.model) || kind;
	const Icon = KIND_ICON[node.kind];
	const status = STATUS[node.status];
	const running = node.status === "running";
	const work = node.current || (running ? (node.kind === "automation" ? "Running on the server" : "Thinking…") : "");
	const border = selected ? "glow border-red" : isRoot && running ? "border-red shadow-[0_0_22px_var(--color-glow)]" : BORDER[node.status];
	const largest = isRoot ? (compact ? 38 : 52) : compact ? 21 : 28;
	return (
		<motion.li
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: 0.25 }}
			className={`absolute left-0 top-0 z-10 ${still ? "" : "transition-transform duration-300 ease-out"}`}
			style={{ width, transform: `translate(${x}px, ${y}px)` }}
		>
			<button
				type="button"
				onClick={() => onSelect(node.id)}
				title={`${kind}: ${title} — click for its log`}
				aria-label={`${kind}: ${title}, ${model}, ${node.status}${work ? `, ${work}` : ""}${isRoot ? "" : `. Started by ${reportsTo}`}`}
				style={{ height }}
				className={`flex w-full flex-col border bg-surface text-left transition-[border-color,box-shadow] duration-300 hover:border-red focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text ${
					compact ? "px-2 py-1.5" : "px-3.5 py-2"
				} ${border}`}
			>
				<span className="flex w-full min-w-0 items-center gap-1.5">
					<Icon size={isRoot ? 14 : 12} strokeWidth={1.8} className={`shrink-0 ${KIND_COLOR[node.kind]}`} />
					<span className={`min-w-0 truncate font-condensed font-semibold uppercase tracking-wide ${isRoot && !compact ? "text-[14px]" : "text-[12.5px]"}`}>
						{title}
					</span>
				</span>
				{/* Keyed by the text, so a new step fades in where the last one was. */}
				<span
					key={work}
					className={`agent-work mt-1 line-clamp-2 w-full font-mono leading-snug [overflow-wrap:anywhere] ${isRoot && !compact ? "text-[11.5px]" : "text-[10.5px]"} ${
						running ? "text-text" : "text-muted"
					}`}
				>
					{work}
				</span>
				<span className={`mt-auto flex w-full min-w-0 items-center gap-1 font-mono ${compact ? "text-[9px]" : "text-[9.5px]"}`}>
					<span className={`flex min-w-0 items-center gap-1 uppercase ${status.look}`}>
						{status.icon ? <status.icon size={10} strokeWidth={3} className="shrink-0" /> : <span className="pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-red" />}
						<span className="truncate">{node.status}</span>
					</span>
					<span className="ml-auto shrink-0 tabular-nums text-muted">{elapsed}</span>
				</span>
			</button>
			<p
				aria-hidden
				className={`flex items-end justify-center font-display leading-none tracking-wide ${
					isRoot ? (running ? "glow-text text-red" : "text-text") : running ? "text-text" : "text-muted"
				}`}
				style={{ height: labelHeight, fontSize: labelSize(model, width, largest) }}
			>
				<span className="truncate">{model}</span>
			</p>
		</motion.li>
	);
});
