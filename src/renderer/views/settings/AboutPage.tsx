import { useEffect, useState } from "react";
import { Bug, FolderOpen, MessageCircle, Star, Stethoscope, Wrench } from "lucide-react";
import type { DoctorCheck, DoctorReport } from "../../../main/system/doctor.ts";
import { useSettings } from "../../state/settings.ts";
import { CREDITS, DISCORD_INVITE, GITHUB_REPO, bugReportUrl } from "../../../shared/about-links.ts";
import { useUi } from "../../state/ui.ts";
import { Button, Section } from "./controls.tsx";
import { isWindows } from "../../platform.ts";

const BADGE: Readonly<Record<DoctorCheck["status"], { readonly text: string; readonly color: string }>> = {
	ok: { text: "[OK]", color: "text-[#73c991]" },
	warn: { text: "[WARN]", color: "text-amber" },
	error: { text: "[ERR]", color: "text-red" },
};

function SystemDoctor(): React.JSX.Element {
	const [report, setReport] = useState<DoctorReport | null>(null);
	const [busy, setBusy] = useState(false);

	const run = async (fix: boolean): Promise<void> => {
		setBusy(true);
		try {
			const next = await window.teez.doctor.run(fix);
			setReport(next);
			if (fix) useUi.getState().toast(next.fixedCount > 0 ? `Cleaned ${next.fixedCount} item${next.fixedCount === 1 ? "" : "s"}.` : "Nothing needed cleaning.", "info");
		} catch (error) {
			useUi.getState().toast(error instanceof Error ? error.message : "The check failed.", "error");
		} finally {
			setBusy(false);
		}
	};

	const anyFixable = report?.checks.some((c) => c.fixable === true && c.fixed !== true) ?? false;

	return (
		<Section title="System Doctor">
			<p className="max-w-3xl pb-2 font-mono text-[11px] leading-relaxed text-muted">Checks your tools, AI sign-ins, Brain vault, skills sync and connections.</p>
			<div className="flex flex-wrap gap-2">
				<Button tone="hot" onClick={() => void run(false)} disabled={busy}>
					<span className="flex items-center gap-1.5">
						<Stethoscope size={12} />
						{busy ? "Running..." : "Run diagnostics"}
					</span>
				</Button>
				<Button onClick={() => void run(true)} disabled={busy} title="Deletes old temporary image folders">
					<span className="flex items-center gap-1.5">
						<Wrench size={12} />
						Clean temp files
					</span>
				</Button>
			</div>
			{report ? (
				<div className="mt-4 max-w-3xl">
					<p className="font-mono text-[11.5px]">
						<span className="text-[#73c991]">{report.summary.ok} ok</span>
						<span className="text-muted">, </span>
						<span className="text-amber">{report.summary.warn} warn</span>
						<span className="text-muted">, </span>
						<span className="text-red">{report.summary.error} error</span>
					</p>
					<ul className="mt-2 border-t border-border/60">
						{report.checks.map((check) => (
							<li key={check.id} className="flex items-start gap-3 border-b border-border/60 py-2">
								<span className={`w-14 shrink-0 font-mono text-[11px] font-semibold ${BADGE[check.status].color}`}>{BADGE[check.status].text}</span>
								<div className="min-w-0 flex-1">
									<p className="text-[14px]">
										{check.label}
										{check.fixed ? <span className="ml-2 font-mono text-[10px] text-[#73c991]">fixed</span> : null}
									</p>
									<p className="break-words font-mono text-[10.5px] text-muted">{check.detail}</p>
								</div>
								{check.fixable && !check.fixed ? (
									<Button onClick={() => void run(true)} disabled={busy}>Fix</Button>
								) : null}
							</li>
						))}
					</ul>
					{anyFixable ? <p className="mt-2 font-mono text-[10.5px] text-amber">Some items can be cleaned up automatically.</p> : null}
				</div>
			) : null}
		</Section>
	);
}

/** "popup" makes it a new window, which the main process sends to the system browser. */
const openOutside = (url: string): void => void window.open(url, "_blank", "popup");

function LinkButton({
	icon: Icon,
	label,
	hint,
	url,
	hot = false,
}: {
	readonly icon: typeof Star;
	readonly label: string;
	readonly hint: string;
	readonly url: string;
	readonly hot?: boolean;
}): React.JSX.Element {
	return (
		<button
			type="button"
			onClick={() => openOutside(url)}
			title={hint}
			className={`cut-corner flex items-center gap-2 px-4 py-2 font-condensed text-xs uppercase tracking-wider ${
				hot ? "btn-hot text-white" : "border border-border bg-surface text-text hover:border-red/60"
			}`}
		>
			<Icon size={14} />
			{label}
		</button>
	);
}

export function AboutPage(): React.JSX.Element {
	const vaultPath = useSettings((s) => s.settings?.vaultPath ?? null);
	const [info, setInfo] = useState<{ version: string; electron: string; userData: string } | null>(null);

	useEffect(() => {
		void window.teez.app.info().then(setInfo);
	}, []);

	const bugUrl = bugReportUrl({ version: info?.version ?? "unknown", electron: info?.electron ?? "unknown", platform: navigator.platform });

	return (
		<>
			<Section title="About">
				<p className="font-display text-3xl tracking-wide">TeezOS {info?.version ?? ""}</p>
				<p className="mt-0.5 font-mono text-[11.5px] text-muted">Made by MarioBelTeez · MIT licensed · free and open source</p>

				<div className="mt-4 flex flex-wrap gap-2">
					<LinkButton icon={Star} label="Star on GitHub" hint={GITHUB_REPO} url={GITHUB_REPO} hot />
					<LinkButton icon={MessageCircle} label="Send feedback" hint="Chat with the developer on Discord" url={DISCORD_INVITE} />
					<LinkButton icon={Bug} label="Report a bug" hint="Opens a GitHub issue with your version filled in" url={bugUrl} />
					<button
						type="button"
						onClick={() => void window.teez.app.openLogs()}
						title="Open the folder containing main.log"
						className="cut-corner flex items-center gap-2 border border-border bg-surface px-4 py-2 font-condensed text-xs uppercase tracking-wider text-text hover:border-red/60"
					>
						<FolderOpen size={14} />
						Open logs folder
					</button>
				</div>

				<dl className="mt-5 grid max-w-3xl grid-cols-[180px_1fr] gap-y-1 font-mono text-[11.5px]">
					<dt className="text-muted">Version</dt>
					<dd>{info?.version ?? "…"}</dd>
					<dt className="text-muted">Electron</dt>
					<dd>{info?.electron ?? "…"}</dd>
					<dt className="text-muted">Brain (vault)</dt>
					<dd>{vaultPath ?? "not found"}</dd>
					<dt className="text-muted">Settings file</dt>
					<dd className="truncate">{info ? `${info.userData}${isWindows ? "\\" : "/"}settings.json` : "…"}</dd>
				</dl>
			</Section>

			<SystemDoctor />

			<Section title="Credits">
				<p className="mb-2 font-mono text-[11.5px] text-muted">TeezOS is built on these projects. Thank you.</p>
				<ul className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-1 font-mono text-[11.5px] sm:grid-cols-2">
					{CREDITS.map((credit) => (
						<li key={credit.name} className="flex gap-2">
							<button type="button" onClick={() => openOutside(credit.url)} className="text-text hover:text-red-hot hover:underline">
								{credit.name}
							</button>
							<span className="text-muted">{credit.what}</span>
						</li>
					))}
				</ul>
			</Section>
		</>
	);
}
