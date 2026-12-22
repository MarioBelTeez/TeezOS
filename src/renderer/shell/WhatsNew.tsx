import { useEffect } from "react";
import { create } from "zustand";
import { X } from "lucide-react";
import { CHANGELOG, whatsNewFor, type ChangelogEntry } from "../../shared/changelog.ts";
import { useUi } from "../state/ui.ts";

/**
 * What's new: the notes of the versions since the last one seen, shown once
 * after an update so changes never arrive unexplained, and on demand from
 * Settings → Updates and the command palette.
 */

/** The version whose notes were last shown on this PC. */
export const SEEN_KEY = "teez.whatsNew.seen";

const useWhatsNew = create<{ readonly entries: readonly ChangelogEntry[] }>(() => ({ entries: [] }));

function markSeen(version: string): void {
	try {
		localStorage.setItem(SEEN_KEY, version);
	} catch {
		// storage unavailable: it shows again next start, which is harmless
	}
}

/** Open the window; with no list, the latest few versions. */
export function openWhatsNew(entries: readonly ChangelogEntry[] = CHANGELOG.slice(0, 4)): void {
	useWhatsNew.setState({ entries });
	useUi.getState().setDialog("whats-new");
}

/**
 * On start: after an update, the notes since the last version seen. Waits
 * for any other dialog (the welcome tour) rather than covering it.
 */
export async function checkWhatsNewOnStart(usedBefore: boolean): Promise<void> {
	const { version } = await window.teez.app.info();
	let lastSeen: string | null = null;
	try {
		lastSeen = localStorage.getItem(SEEN_KEY);
	} catch {
		lastSeen = null;
	}
	const entries = whatsNewFor(version, lastSeen, usedBefore);
	if (entries.length === 0) {
		// A fresh install: start counting from here, so the next update shows its notes.
		if (lastSeen === null) markSeen(version);
		return;
	}
	if (useUi.getState().dialog !== null) return;
	markSeen(version);
	openWhatsNew(entries);
}

export function WhatsNew({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
	const entries = useWhatsNew((s) => s.entries);

	useEffect(() => {
		const onKey = (event: KeyboardEvent): void => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="What's new in TeezOS"
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-xs"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div className="cut-corner relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden border border-red-hot/50 bg-bg shadow-[0_0_50px_rgba(232,0,45,0.22)]">
				<div className="h-1 w-full bg-linear-to-r from-red-hot via-red to-transparent" />
				<div className="flex items-center justify-between border-b border-border bg-surface px-6 py-3.5">
					<span className="skew-band px-2 py-0.5 font-condensed text-[11px] font-bold uppercase tracking-widest text-white">What's new</span>
					<button type="button" title="Close (Esc)" onClick={onClose} className="text-muted hover:text-text">
						<X size={16} />
					</button>
				</div>
				<div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
					{entries.length === 0 ? <p className="font-mono text-[12px] text-muted">No notes for this version.</p> : null}
					{entries.map((entry) => (
						<section key={entry.version}>
							<h2 className="font-condensed text-[18px] font-bold uppercase tracking-wide text-text">
								TeezOS {entry.version} <span className="ml-2 font-mono text-[11px] font-normal normal-case tracking-normal text-muted">{entry.date}</span>
							</h2>
							{entry.sections.map((section) => (
								<div key={section.title} className="mt-2.5">
									<h3 className="font-mono text-[10.5px] uppercase tracking-widest text-red-hot">{section.title}</h3>
									<ul className="mt-1 space-y-1.5">
										{section.items.map((item) => (
											<li key={item} className="flex gap-2 text-[13px] leading-relaxed text-text/90">
												<span className="mt-[0.55em] h-1 w-1 shrink-0 bg-red-hot" />
												<span>{item}</span>
											</li>
										))}
									</ul>
								</div>
							))}
						</section>
					))}
				</div>
				<div className="flex justify-end border-t border-border bg-surface px-6 py-3">
					<button type="button" onClick={onClose} className="cut-corner btn-hot px-4 py-1.5 font-condensed text-[12px] uppercase tracking-wider text-white">
						Got it
					</button>
				</div>
			</div>
		</div>
	);
}
