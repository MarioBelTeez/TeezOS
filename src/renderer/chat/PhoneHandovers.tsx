import { useState } from "react";
import { Smartphone, X } from "lucide-react";
import { usePhoneHandovers } from "./phone-handover.ts";
import { bringBack } from "./remote-control.ts";

/** One bar per chat of this workspace that is on the phone, with Bring back. */
export function PhoneHandovers({ workspaceId }: { readonly workspaceId: string }): React.JSX.Element | null {
	const all = usePhoneHandovers((s) => s.handovers);
	const [busy, setBusy] = useState<string | null>(null);
	const here = all.filter((h) => h.workspaceId === workspaceId);
	if (here.length === 0) return null;
	return (
		<div className="flex flex-col border-b border-border">
			{here.map((h) => (
				<div key={h.sessionId} className="flex items-center gap-2 bg-red/10 px-3 py-1 font-mono text-[11px]">
					<Smartphone size={12} className="shrink-0 text-red-hot" />
					<span className="min-w-0 flex-1 truncate">
						«{h.title}» is on your phone
					</span>
					<button
						type="button"
						disabled={busy === h.sessionId}
						onClick={() => {
							setBusy(h.sessionId);
							void bringBack(h).finally(() => setBusy(null));
						}}
						className="px-2 ring-1 ring-border hover:text-red-hot disabled:opacity-50"
					>
						{busy === h.sessionId ? "Bringing back…" : "Bring back"}
					</button>
					<button
						type="button"
						title="Hide (the session stays in its terminal and in Past sessions)"
						onClick={() => usePhoneHandovers.getState().remove(h.sessionId)}
						className="text-muted hover:text-text"
					>
						<X size={12} />
					</button>
				</div>
			))}
		</div>
	);
}
