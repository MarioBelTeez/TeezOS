import { Check, Download, LogIn, LogOut, RefreshCw } from "lucide-react";
import { ghRowView, type GhStatus } from "../../shared/github-cli.ts";

/**
 * Settings → Chat (and onboarding's connect step): the GitHub CLI row.
 * Presentational only — the status and the handlers come from the parent, so
 * every state renders in a test without Electron.
 */
export function GitHubCliRow({
	status,
	busy,
	disabled,
	onInstall,
	onSignIn,
	onSignOut,
	onRefresh,
}: {
	readonly status: GhStatus | null;
	readonly busy: "install" | "refresh" | null;
	readonly disabled: boolean;
	readonly onInstall: () => void;
	readonly onSignIn: () => void;
	readonly onSignOut: () => void;
	readonly onRefresh: () => void;
}): React.JSX.Element {
	const view = ghRowView(status);
	const off = disabled || busy !== null;
	return (
		<div
			className={`cut-corner flex flex-wrap items-center justify-between gap-4 border p-4 ${
				view.tone === "ready" ? "border-emerald-500/40 bg-emerald-500/5" : "border-border bg-surface"
			}`}
		>
			<div className="min-w-0 flex-1 space-y-1">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-condensed text-base font-semibold uppercase tracking-wider text-text">GitHub CLI</span>
					{view.tone === "ready" ? (
						<span className="flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-400">
							<Check size={11} />
							{view.label}
						</span>
					) : view.tone === "warn" ? (
						<span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-300">{view.label}</span>
					) : (
						<span className="rounded bg-bg px-2 py-0.5 font-mono text-[10px] text-muted">{view.label}</span>
					)}
					{status?.version ? <span className="font-mono text-[10px] text-muted">v{status.version}</span> : null}
				</div>
				<p className="font-mono text-[11px] text-muted">
					Optional. Lets your AIs open PRs, read issues and cut releases with <code>gh</code>. Signing in happens in gh itself; TeezOS never sees the token.
				</p>
			</div>
			<div className="flex items-center gap-2">
				{view.actions.includes("install") ? (
					<button
						type="button"
						disabled={off}
						onClick={onInstall}
						className="cut-corner btn-hot flex items-center gap-1.5 px-3.5 py-1.5 font-condensed text-xs uppercase tracking-wider text-white disabled:opacity-50"
					>
						<Download size={13} />
						<span>{busy === "install" ? "Installing…" : "Install"}</span>
					</button>
				) : null}
				{view.actions.includes("sign-in") ? (
					<button
						type="button"
						disabled={off}
						onClick={onSignIn}
						className="cut-corner btn-hot flex items-center gap-1.5 px-3.5 py-1.5 font-condensed text-xs uppercase tracking-wider text-white disabled:opacity-50"
					>
						<LogIn size={13} />
						<span>Sign in</span>
					</button>
				) : null}
				{view.actions.includes("sign-out") ? (
					<button
						type="button"
						disabled={off}
						onClick={onSignOut}
						className="cut-corner flex items-center gap-1.5 border border-border bg-surface px-3 py-1.5 font-condensed text-xs uppercase tracking-wider text-muted hover:border-red/50 hover:text-text disabled:opacity-50"
					>
						<LogOut size={12} />
						<span>Sign out</span>
					</button>
				) : null}
				{view.actions.includes("refresh") ? (
					<button
						type="button"
						aria-label="Refresh GitHub CLI status"
						title="Refresh"
						disabled={off}
						onClick={onRefresh}
						className="cut-corner flex items-center border border-border bg-surface px-2 py-1.5 text-muted hover:border-red/50 hover:text-text disabled:opacity-50"
					>
						<RefreshCw size={12} className={busy === "refresh" ? "animate-spin" : ""} />
					</button>
				) : null}
			</div>
		</div>
	);
}
