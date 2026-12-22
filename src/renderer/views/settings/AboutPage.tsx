import { useEffect, useState } from "react";
import { Bug, FolderOpen, MessageCircle, Star } from "lucide-react";
import { useSettings } from "../../state/settings.ts";
import { CREDITS, DISCORD_INVITE, GITHUB_REPO, bugReportUrl } from "../../../shared/about-links.ts";
import { Section } from "./controls.tsx";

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
					<dd className="truncate">{info ? `${info.userData}\\settings.json` : "…"}</dd>
				</dl>
			</Section>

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
