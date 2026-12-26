import { memo } from "react";
import { motion } from "framer-motion";
import { Check, Minus, X } from "lucide-react";
import { arrowsFor } from "./map-layout.ts";
import type { LinkFlow } from "./map-scenes.ts";
import type { AgentStatus } from "./tree.ts";

/**
 * The line between an agent and whoever started it. Arrowheads travel along
 * it towards whoever is being sent something; a finished one is still, and
 * says how it ended by its line (solid, dashed or dotted) and by the mark
 * where it meets the agent. All motion is CSS, so a moving link never renders.
 */

/** Pixels an arrowhead covers in a second. */
const ARROW_SPEED = 38;

const LINE: Readonly<Record<AgentStatus, string>> = {
	running: "agent-link-out",
	done: "",
	failed: "agent-link-failed",
	cancelled: "agent-link-cancelled",
};

const MARK: Readonly<Record<Exclude<AgentStatus, "running">, { readonly icon: typeof Check; readonly look: string }>> = {
	done: { icon: Check, look: "border-done text-done" },
	failed: { icon: X, look: "border-red text-red" },
	cancelled: { icon: Minus, look: "border-muted text-muted" },
};

export const MapLink = memo(function MapLink({
	d,
	length,
	portX,
	portY,
	status,
	flow,
}: {
	/** From the parent to the agent. */
	readonly d: string;
	readonly length: number;
	readonly portX: number;
	readonly portY: number;
	readonly status: AgentStatus;
	readonly flow: LinkFlow;
}): React.JSX.Element {
	const { count, step } = arrowsFor(length);
	const mark = status === "running" ? null : MARK[status];
	const line = status === "done" && flow === "back" ? "agent-link-back" : LINE[status];
	return (
		<motion.div
			aria-hidden
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: 0.25 }}
			className="pointer-events-none absolute inset-0"
		>
			<svg className="absolute inset-0 h-full w-full overflow-visible">
				<path className={`agent-link ${line}`} d={d} />
			</svg>
			{flow === "still"
				? null
				: Array.from({ length: count }, (_, index) => (
						<span
							key={index}
							className={`agent-arrow ${flow === "back" ? "agent-arrow-back" : ""} ${flow === "back" && status === "done" ? "text-done" : "text-red"}`}
							style={
								{
									offsetPath: `path("${d}")`,
									"--from": `${index * step}%`,
									"--to": `${(index + 1) * step}%`,
									"--pace": `${Math.round((length / count / ARROW_SPEED) * 1000)}ms`,
								} as React.CSSProperties
							}
						/>
					))}
			{/* Above the boxes: it sits on the agent's edge. */}
			<span
				className={`absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border ${
					mark ? `h-[15px] w-[15px] bg-surface ${mark.look}` : "h-2 w-2 border-red bg-red"
				}`}
				style={{ left: portX, top: portY }}
			>
				{mark ? <mark.icon size={10} strokeWidth={3} /> : null}
			</span>
		</motion.div>
	);
});
