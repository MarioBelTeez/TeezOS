import { memo } from "react";
import { effortName } from "../../../shared/effort.ts";
import { useModelLabel } from "../../state/agents.ts";
import { KIND_LABEL, stepOf } from "../AgentCard.tsx";
import type { AgentNode } from "../tree.ts";
import type { Member } from "./members.ts";
import type { Labels } from "./scale.ts";

/** A character's name: the model it runs on, and below it what it works on. The button around both opens its log. */

/** What a character is up to, in words. */
export function statusText(node: AgentNode, asks: boolean): string {
	if (asks) return "Waiting for you";
	switch (node.status) {
		case "running":
			return "Working";
		case "done":
			return "Done";
		case "failed":
			return "Failed";
		case "cancelled":
			return "Stopped";
	}
}

export function statusColor(node: AgentNode, asks: boolean): string {
	if (asks) return "text-amber";
	if (node.status === "done") return "text-done";
	return node.status === "cancelled" ? "text-muted" : "text-red";
}

/** What it is doing just now, or nothing once it is over. */
export const currentStep = (node: AgentNode): string => stepOf(node) || (node.status === "running" ? (node.kind === "automation" ? "Running on the server" : "Thinking…") : "");

/** Bebas Neue's capitals are about this wide, as a share of the font size. */
const LETTER_WIDTH = 0.42;
const MIN_NAME = 14;

/** The size a name is written in: as large as asked, less when it would not fit. */
export function nameSize(text: string, width: number, largest: number): number {
	return Math.max(MIN_NAME, Math.min(largest, Math.floor(width / (Math.max(1, text.length) * LETTER_WIDTH))));
}

export const NameTag = memo(function NameTag({
	member,
	startedBy,
	asks,
	labels,
	bodyHeight,
	onSelect,
	onPoint,
}: {
	readonly member: Member;
	readonly startedBy: string | null;
	readonly asks: boolean;
	readonly labels: Labels;
	/** The part of the button the character stands in. */
	readonly bodyHeight: number;
	readonly onSelect: (id: string) => void;
	/** The pointer or the keyboard is on it, or (null) no longer. */
	readonly onPoint: (id: string | null) => void;
}): React.JSX.Element {
	const { node, title, leads } = member;
	const kind = KIND_LABEL[node.kind];
	const model = useModelLabel(node.model) || kind;
	const running = node.status === "running";
	const width = leads ? labels.rootWidth : labels.width;
	const largest = leads ? (labels.compact ? 28 : 36) : labels.compact ? 19 : 22;
	const step = currentStep(node);
	const effort = effortName(node.effort ?? "");
	// Anything but plain work or a plain result says so in words, not only by its face.
	const status = asks || node.status === "failed" || node.status === "cancelled" ? statusText(node, asks) : null;
	return (
		<button
			type="button"
			onClick={() => onSelect(node.id)}
			onPointerEnter={() => onPoint(node.id)}
			onPointerLeave={() => onPoint(null)}
			onFocus={(event) => event.currentTarget.matches(":focus-visible") && onPoint(node.id)}
			onBlur={() => onPoint(null)}
			aria-label={`${model}, ${effort ? `${effort} effort, ` : ""}${kind}: ${title}. ${statusText(node, asks)}${step ? `: ${step}` : ""}.${startedBy ? ` Started by ${startedBy}.` : ""} Opens its log`}
			className="group flex w-full flex-col items-center text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
			style={{ paddingTop: bodyHeight + 4, height: bodyHeight + (leads ? labels.rootHeight : labels.height) }}
		>
			<span
				className={`max-w-full shrink-0 truncate font-display leading-none tracking-wide transition-colors ${
					leads ? (running ? "glow-text text-red" : "text-text") : running || asks ? "text-text" : "text-muted group-hover:text-text"
				}`}
				style={{ fontSize: nameSize(model, width, largest) }}
			>
				{model}
			</span>
			<span className={`mt-0.5 w-full shrink-0 truncate font-condensed leading-[1.25] text-muted ${labels.compact ? "text-[11.5px]" : leads ? "text-[13.5px]" : "text-[12.5px]"}`}>
				{status ? <span className={`font-semibold ${statusColor(node, asks)}`}>{status} · </span> : null}
				{effort ? <span className="font-semibold text-text">{effort} · </span> : null}
				{title}
			</span>
		</button>
	);
});
