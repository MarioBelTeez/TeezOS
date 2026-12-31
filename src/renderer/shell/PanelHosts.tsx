import { createPortal } from "react-dom";
import { PanelTopClose } from "lucide-react";
import { PANEL_KINDS, type PanelKind } from "../../shared/desks.ts";
import { useUi } from "../state/ui.ts";
import { PANEL_CONTENT, PANEL_ICON } from "./Desk.tsx";
import { PANEL_LABEL, closePanel } from "./dock-actions.ts";
import { PanelWindow } from "./panel-window.ts";
import { hostOf, usePlaces } from "./popout-store.ts";
import { moveBack } from "./popouts.ts";
import { isMac } from "../platform.ts";

/**
 * Draws every open panel, each into an element of its own (popout-store.ts)
 * that sits on the desk or in a window. Rendered from here rather than from the
 * grid, a panel keeps its state when it moves from one to the other.
 */
export function PanelHosts(): React.JSX.Element {
	const { slots, popped, parked, rounds } = usePlaces();
	return (
		<>
			{PANEL_KINDS.filter((panel) => slots[panel] || popped[panel] || parked.includes(panel)).map((panel) => {
				const Content = PANEL_CONTENT[panel];
				const parts = popped[panel];
				return (
					<PanelWindow.Provider key={`${panel}:${rounds[panel] ?? 0}`} value={parts?.win ?? window}>
						{createPortal(<Content />, hostOf(panel))}
						{parts ? createPortal(<WindowBar panel={panel} />, parts.bar) : null}
					</PanelWindow.Provider>
				);
			})}
		</>
	);
}

/** The top of a panel's own window: drag it to move the window; the system draws the window buttons at its right (left on a Mac). */
function WindowBar({ panel }: { readonly panel: PanelKind }): React.JSX.Element {
	const Icon = PANEL_ICON[panel];
	return (
		<header className={`drag-region relative flex h-8 shrink-0 items-center gap-1 border-b border-border bg-surface ${isMac ? "pr-3 pl-[76px]" : "pr-[150px] pl-3"}`}>
			<span className="pointer-events-none absolute inset-x-0 -bottom-px h-px bg-linear-to-r from-transparent via-red/60 to-transparent" />
			<div
				className="no-drag flex h-full min-w-0 items-center gap-1.5 pr-2 font-condensed text-[12px] tracking-[0.12em] uppercase"
				onContextMenu={(event) => {
					event.preventDefault();
					useUi.getState().openMenu(event.clientX, event.clientY, [
						{ label: "Move back to main window", onSelect: () => moveBack(panel) },
						{ separator: true },
						{ label: "Close", onSelect: () => closePanel(panel) },
					]);
				}}
			>
				<Icon size={13} strokeWidth={1.7} className="shrink-0" />
				<span className="truncate">{PANEL_LABEL[panel]}</span>
			</div>
			<button
				type="button"
				title="Move back to main window"
				aria-label="Move back to main window"
				onClick={() => moveBack(panel)}
				className="no-drag flex h-6 w-6 shrink-0 items-center justify-center text-muted hover:text-text"
			>
				<PanelTopClose size={14} />
			</button>
		</header>
	);
}
