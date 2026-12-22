import { useEffect, useState, type ReactNode } from "react";
import { browserStorage } from "../draft.ts";
import { enablePush, pushState, sendTestPush, type PushState } from "../push.ts";
import { dictationAutoSend, setDictationAutoSend } from "../voice.ts";
import { Sheet } from "./ui.tsx";

/**
 * The phone's settings, from the gear on the PC tab: notifications (state,
 * turn on, send a test) and dictation (send after dictation). Everything
 * else is set up on the PC.
 */

const storage = browserStorage();

const STATE_TEXT: Readonly<Record<PushState, string>> = {
	unsupported: "This browser cannot get notifications.",
	"needs-install": "Add TeezOS to your Home Screen to get notifications.",
	ask: "Off. Turn them on to hear about approvals, finished chats, runs and alerts.",
	denied: "Refused. Turn them on in iOS Settings › Notifications › TeezOS.",
	on: "On for this phone.",
};

export function SettingsSheet({ onClose }: { onClose: () => void }): ReactNode {
	const [state, setState] = useState<PushState | null>(null);
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
	const [autoSend, setAutoSend] = useState(() => dictationAutoSend(storage));

	useEffect(() => {
		void pushState()
			.then(setState)
			.catch(() => setState("unsupported"));
	}, []);

	const run = async (task: () => Promise<{ ok: boolean; error?: string }>, success: string): Promise<void> => {
		setBusy(true);
		setResult(null);
		const outcome = await task();
		setBusy(false);
		setResult(outcome.ok ? { text: success, ok: true } : { text: outcome.error ?? "Something went wrong.", ok: false });
		setState(await pushState().catch(() => "unsupported" as const));
	};

	return (
		<Sheet title="Settings" onClose={onClose}>
			<div className="flex flex-col gap-3">
				<section className="flex flex-col gap-2">
					<h3 className="font-display text-[20px] tracking-wider">Notifications</h3>
					<p className="text-[15px] text-muted">{state ? STATE_TEXT[state] : "…"}</p>
					{state === "ask" ? (
						<button type="button" disabled={busy} className="btn-hot h-12 rounded-xl font-display text-[20px] tracking-wider" onClick={() => void run(enablePush, "Notifications are on.")}>
							{busy ? "…" : "Enable notifications"}
						</button>
					) : null}
					{state === "on" ? (
						<button
							type="button"
							disabled={busy}
							className="h-12 rounded-xl border border-border font-display text-[20px] tracking-wider active:bg-surface-2"
							onClick={() => void run(sendTestPush, "Sent. It should show in a few seconds (lock the phone to see it as a banner).")}
						>
							{busy ? "…" : "Send test notification"}
						</button>
					) : null}
					{result ? <p className={`text-[14px] ${result.ok ? "text-ok" : "text-amber"}`}>{result.text}</p> : null}
				</section>
				<section className="flex flex-col gap-2 border-t border-border pt-3">
					<h3 className="font-display text-[20px] tracking-wider">Dictation</h3>
					<label className="flex min-h-11 items-center gap-3 text-[16px]">
						<input
							type="checkbox"
							className="h-5 w-5 accent-[var(--color-red)]"
							checked={autoSend}
							onChange={(event) => {
								setDictationAutoSend(storage, event.target.checked);
								setAutoSend(event.target.checked);
							}}
						/>
						Send after dictation
					</label>
					<p className="text-[14px] text-muted">Hold Mic beside Send, talk, let go. Off: the text waits in the box for you to check. On: it goes straight out.</p>
				</section>
			</div>
		</Sheet>
	);
}
