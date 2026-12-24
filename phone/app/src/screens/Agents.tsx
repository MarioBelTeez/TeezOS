import { useEffect, useState, type ReactNode } from "react";
import type { Job, Run } from "../../../../runner/src/types.ts";
import type { MirrorAgents } from "../../../../src/shared/mirror.ts";
import { agentRows, limitGroups, needsYou, type AgentFilter, type AgentRow, type LimitGroup, type LimitRow } from "../agents-view.ts";
import { usePullToRefresh, useResource } from "../components/hooks.ts";
import { Dot, Empty, ErrorLine, Panel, PullHint, ScreenHeader, SectionTitle } from "../components/ui.tsx";
import { ago } from "../format.ts";
import { RunDetail } from "./RunDetail.tsx";

/**
 * Agents: what is working on the PC, at a glance. Each Orchestrator with its
 * subagents and the workers it started nested under it, plain chats on their
 * own; every row says what it is, its status and the model it runs on. A row
 * opens its chat in the PC tab. Below, every plan limit the PC knows (each
 * AI's 5-hour window and week). Automations moved to the Server tab, where
 * they run; an old notification for a run (`/agents/<run id>`) still opens
 * its log here. Polled every few seconds, never streamed, so a chat writing
 * hundreds of tokens a second costs the phone nothing.
 */

type RunsData = { jobs: Job[]; runs: Run[] };
type Props = { active: boolean; routeId: string | null; onRoute: (id: string | null) => void; onOpenPc: (chatId: string) => void };

const AGENTS_MS = 3000;
const TICK_MS = 2000;
const INDENT = ["", "pl-4", "pl-8", "pl-12", "pl-16", "pl-20", "pl-24"] as const;
const BAR: Readonly<Record<LimitRow["tone"], string>> = { ok: "bg-red", warn: "bg-amber", bad: "bg-red-hot" };
const FIGURE: Readonly<Record<LimitRow["tone"], string>> = { ok: "text-text", warn: "text-amber", bad: "text-red-hot" };

function Row({ row, onOpen }: { row: AgentRow; onOpen: (row: AgentRow) => void }): ReactNode {
	return (
		<li className={INDENT[Math.min(row.depth, INDENT.length - 1)]}>
			<button
				type="button"
				onClick={() => onOpen(row)}
				className={`flex min-h-14 w-full items-start gap-2.5 border-b border-border py-2 text-left active:bg-surface-2 ${row.depth > 0 ? "border-l border-l-border pl-2" : ""}`}
			>
				<span className="pt-2">
					<Dot tone={row.tone} />
				</span>
				<span className="min-w-0 flex-1">
					<span className="flex items-baseline gap-2">
						<span className={`min-w-0 flex-1 truncate ${row.depth === 0 ? "text-[17px]" : "text-[15px]"}`}>{row.title}</span>
						<span className={`shrink-0 font-mono text-[12px] ${row.waiting ? "text-amber" : "text-muted"}`}>{row.status}</span>
					</span>
					<span className="block truncate font-mono text-[12px] text-muted">
						<span className={row.kind === "Orchestrator" ? "text-red-hot" : ""}>{row.kind}</span> · <span className="text-text/90">{row.model}</span> · {row.time}
					</span>
					{row.current ? <span className="block truncate font-mono text-[12px] text-text/80">{row.current}</span> : null}
				</span>
			</button>
		</li>
	);
}

/** Each AI's 5-hour window and week, % used and when it resets; a window not reported says "no data". */
function Limits({ groups }: { groups: readonly LimitGroup[] }): ReactNode {
	return (
		<div className="space-y-3">
			{groups.map((group) => (
				<Panel key={group.id}>
					<p className="mb-1 font-display text-[18px] tracking-wider">{group.name}</p>
					<ul>
						{group.rows.map((limit) => (
							<li key={limit.label} className="py-1">
								<div className="flex items-baseline gap-2 font-mono text-[13px]">
									<span className="min-w-0 flex-1 truncate text-muted">{limit.label}</span>
									<span className={limit.pct === null ? "text-muted" : FIGURE[limit.tone]}>{limit.pct === null ? "no data" : `${limit.pct}% used`}</span>
								</div>
								{limit.pct === null ? null : (
									<div className="mt-1 h-1.5 overflow-hidden bg-border" role="meter" aria-label={`${group.name} ${limit.label} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={limit.pct}>
										<div className={`h-full ${BAR[limit.tone]}`} style={{ width: `${Math.min(100, Math.max(0, limit.pct))}%` }} />
									</div>
								)}
								{limit.resets ? <p className="mt-0.5 font-mono text-[12px] text-muted">{limit.resets}</p> : null}
							</li>
						))}
					</ul>
				</Panel>
			))}
		</div>
	);
}

export function Agents({ active, routeId, onRoute, onOpenPc }: Props): ReactNode {
	const listing = active && routeId === null;
	const agents = useResource<MirrorAgents>("/api/mirror/agents", listing, AGENTS_MS);
	// Only to open an old run notification's log (automations live in the Server tab).
	const runs = useResource<RunsData>("/api/runs", active && routeId !== null, 10_000);
	const pull = usePullToRefresh(() => agents.reload());
	const [filter, setFilter] = useState<AgentFilter>("all");
	const [now, setNow] = useState(() => Date.now());
	/** The server's clock minus the phone's: times are measured on the server. */
	const [skew, setSkew] = useState(0);

	useEffect(() => {
		if (agents.data) setSkew(agents.data.now - Date.now());
	}, [agents.data]);

	// Elapsed times tick while the list is on screen; nothing runs when it is not.
	useEffect(() => {
		if (!listing) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, [listing]);

	if (routeId !== null) {
		const run = runs.data?.runs.find((r) => r.id === routeId);
		const job = runs.data?.jobs.find((j) => j.id === run?.jobId) ?? null;
		return <RunDetail runId={routeId} job={job} active={active} onBack={() => onRoute(null)} />;
	}

	const serverNow = now + skew;
	const rows = agentRows(agents.data, filter, serverNow);
	const waiting = needsYou(agents.data);
	const usage = agents.data?.usage ?? null;
	const open = (row: AgentRow): void => {
		if (row.chatId) onOpenPc(row.chatId);
	};

	return (
		<section className="flex h-full flex-col">
			<ScreenHeader title="Agents" />
			<div className="scroll-y safe-x min-h-0 flex-1 pb-6" {...pull.handlers}>
				<PullHint state={pull.state} />
				<div role="tablist" aria-label="Show" className="my-3 flex gap-2">
					{(["all", "needs-you"] as const).map((id) => (
						<button
							key={id}
							type="button"
							role="tab"
							aria-selected={filter === id}
							onClick={() => setFilter(id)}
							className={`h-10 flex-1 border font-display text-[18px] tracking-wider ${filter === id ? "border-red bg-red/15 text-text" : "border-border text-muted"}`}
						>
							{id === "all" ? "All" : `Needs you${waiting > 0 ? ` (${waiting})` : ""}`}
						</button>
					))}
				</div>
				{agents.error ? <ErrorLine text={agents.error.text} offline={agents.error.offline} /> : null}
				{agents.data && !agents.data.connected ? <p className="mb-2 font-mono text-[13px] text-muted">PC offline · its agents as they last were</p> : null}
				{agents.data && rows.length === 0 ? (
					<Empty>{filter === "needs-you" ? "Nothing is waiting on you." : "Nothing is working on the PC lately. Orchestrators with their workers, chats and their subagents show here."}</Empty>
				) : null}
				<ul>
					{rows.map((row) => (
						<Row key={row.key} row={row} onOpen={open} />
					))}
				</ul>

				<SectionTitle>Usage limits</SectionTitle>
				{usage ? <p className="-mt-1 mb-2 font-mono text-[12px] text-muted">From the PC · read {ago(usage.at, serverNow)}</p> : null}
				{agents.data && !usage ? <Empty>No data yet: the PC sends its plan limits once it is connected with TeezOS 1.1.2 or later.</Empty> : null}
				<Limits groups={limitGroups(usage, serverNow)} />
			</div>
		</section>
	);
}
