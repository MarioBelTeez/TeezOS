import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { motion } from "framer-motion";
import { useUi, type Toast } from "../state/ui.ts";
import { usePlaces } from "./popout-store.ts";
import { placeMenu } from "./place-menu.ts";
import { POP_IN } from "./motion.ts";
import { shortcuts } from "../platform.ts";

/** Drawn in a panel's own window when it belongs there. */
export function inWindow(win: Window | null, node: React.JSX.Element): React.JSX.Element | React.ReactPortal {
	return win && win !== window && !win.closed ? createPortal(node, win.document.body) : node;
}

/** The right-click menu, drawn at the pointer (or under a button) and kept on screen. */
export function ContextMenu(): React.JSX.Element | React.ReactPortal | null {
	const menu = useUi((s) => s.menu);
	const close = useUi((s) => s.closeMenu);
	const box = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState({ left: 0, top: 0 });

	useLayoutEffect(() => {
		if (!menu || !box.current) return;
		// Measured after mount, before paint: the menu's size is only known now.
		const { width, height } = box.current.getBoundingClientRect();
		setPosition(placeMenu(menu, { width, height }, { width: menu.win.innerWidth, height: menu.win.innerHeight }));
	}, [menu]);

	useEffect(() => {
		if (!menu) return;
		const { win } = menu;
		const dismiss = (event: Event): void => {
			if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
			if (event.type === "mousedown" && box.current?.contains(event.target as Node)) return;
			close();
		};
		win.addEventListener("mousedown", dismiss);
		win.addEventListener("keydown", dismiss);
		win.addEventListener("blur", close);
		return () => {
			win.removeEventListener("mousedown", dismiss);
			win.removeEventListener("keydown", dismiss);
			win.removeEventListener("blur", close);
		};
	}, [menu, close]);

	if (!menu) return null;
	// The outer box is measured and placed; the inner one animates, so its scale never skews the measurement.
	return inWindow(
		menu.win,
		<div ref={box} role="menu" className="fixed z-50 min-w-52 shadow-2xl shadow-black/60" style={position}>
			<motion.div {...POP_IN} className="glass border border-red/20 py-1">
				{menu.items.map((item, index) =>
					"separator" in item ? (
						item.label ? (
							<div
								key={`sep-${index}`}
								className={`px-3 pt-1.5 pb-0.5 font-condensed text-[10px] font-semibold uppercase tracking-wider text-muted ${index > 0 ? "mt-1 border-t border-border" : ""}`}
							>
								{item.label}
							</div>
						) : (
							<div key={`sep-${index}`} className="my-1 h-px bg-border" />
						)
					) : (
						<button
							key={item.label}
							type="button"
							role="menuitem"
							disabled={item.disabled}
							// Keeps focus and the selection where the right-click was, so Cut/Paste act on that field.
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => {
								close();
								item.onSelect();
							}}
							className={`flex w-full items-center justify-between gap-6 px-3 py-1 text-left text-[13px] enabled:hover:bg-red/20 enabled:hover:shadow-[inset_2px_0_0_var(--color-red-hot)] disabled:opacity-40 ${
								item.danger ? "text-[#ff4d6a]" : "text-text"
							}`}
						>
							{item.label}
							{item.hint ? <span className="font-mono text-[10px] text-muted">{shortcuts(item.hint)}</span> : null}
						</button>
					),
				)}
			</motion.div>
		</div>,
	);
}

/** Each toast in the window that was in use when it came up; in the main one once that has closed. */
export function Toasts(): React.JSX.Element {
	const toasts = useUi((s) => s.toasts);
	const popped = usePlaces((s) => s.popped);
	const others = Object.values(popped).map((parts) => parts.win);
	const elsewhere = (toast: Toast): boolean => others.some((win) => win === toast.win);
	return (
		<>
			<ToastStack toasts={toasts.filter((toast) => !elsewhere(toast))} />
			{Object.entries(popped).map(([panel, { win }]) => {
				const here = toasts.filter((toast) => toast.win === win);
				return here.length > 0 ? <Fragment key={panel}>{inWindow(win, <ToastStack toasts={here} />)}</Fragment> : null;
			})}
		</>
	);
}

function ToastStack({ toasts }: { readonly toasts: readonly Toast[] }): React.JSX.Element {
	const dismiss = useUi((s) => s.dismissToast);
	return (
		<div className="pointer-events-none fixed right-4 bottom-8 z-50 flex w-80 flex-col gap-2">
			{toasts.map((toast) => (
				<motion.div
					key={toast.id}
					{...POP_IN}
					className={`glass pointer-events-auto flex items-start gap-2 border px-3 py-2 text-[13px] ${
						toast.tone === "error"
							? "border-red/60"
							: toast.tone === "success"
								? "border-[#22c55e]/50"
								: "border-border"
					}`}
				>
					<span className="min-w-0 flex-1 break-words">{toast.text}</span>
					<button type="button" aria-label="Dismiss" onClick={() => dismiss(toast.id)} className="text-muted hover:text-text">
						<X size={13} />
					</button>
				</motion.div>
			))}
		</div>
	);
}
