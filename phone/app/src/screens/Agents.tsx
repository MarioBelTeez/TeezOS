import { useEffect, useState, type ReactNode } from "react";
import type { Job, Run } from "../../../../runner/src/types.ts";
import type { MirrorAgents } from "../../../../src/shared/mirror.ts";
import { agentRows, needsYou, type AgentFilter, type AgentRow } from "../agents-view.ts";
import { postJson } from "../api.ts";
import { usePullToRefresh, useResource } from "../components/hooks.ts";
import { Dot, Empty, ErrorLine, PullHint, ScreenHeader, SectionTitle } from "../components/ui.tsx";
import { RunDetail } from "./RunDetail.tsx";

/**
 * Agents: what is working, at a glance. The PC's Agents view (each chat that
 * worked, its subagents and Antigravity runs, with the latest step) and the
 * server's automation runs, newest first. A PC row opens that chat in the PC
 * tab; a run opens its live log. Below, the automation jobs with Run now
 * (what the Runs tab had). Polled every few seconds, never streamed, so a
 * chat writing hundreds of tokens a second costs the phone nothing.
 */

type RunsData = { jobs: Job[]; runs: Run[] };
type Props = { active: boolean; routeId: string | null; onRoute: (id: string | null) => void; onOpenPc: (chatId: string) => void };

const AGENTS_MS = 3000;
const RUNS_MS = 10_000;
const TICK_MS = 2000;
const INDENT = ["", "pl-4", "pl-8", "pl-12", "pl-16", "pl-20", "pl-24"] as const;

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
						{row.detail} · {row.time}
					</span>
					{row.current ? <span className="block truncate font-mono text-[12px] text-text/80">{row.current}</span> : null}
				</span>
			</button>
		</li>
	);
}

export function Agents({ active, routeId, onRoute, onOpenPc }: Props): ReactNode {
	const listing = active && routeId === null;
	const agents = useResource<MirrorAgents>("/api/mirror/agents", listing, AGENTS_MS);
	const runs = useResource<RunsData>("/api/runs", listing, RUNS_MS);
	const pull = usePullToRefresh(() => Promise.all([agents.reload(), runs.reload()]));
	const [filter, setFilter] = useState<AgentFilter>("all");
	const [now, setNow] = useState(() => Date.now());
	/** The server's clock minus the phone's: times are measured on the server. */
	const [skew, setSkew] = useState(0);
	const [starting, setStarting] = useState<string | null>(null);
	const [failure, setFailure] = useState<{ text: string; offline: boolean } | null>(null);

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

	const rows = agentRows(agents.data, runs.data?.runs ?? [], filter, now + skew);
	const waiting = needsYou(agents.data);
	const open = (row: AgentRow): void => {
		if (row.runId) onRoute(row.runId);
		else if (row.chatId) onOpenPc(row.chatId);
	};
	const runNow = async (job: Job): Promise<void> => {
		setStarting(job.id);
		const result = await postJson<Run>(`/api/jobs/${job.id}/run`, {});
		setStarting(null);
		if (result.ok) onRoute(result.data.id);
		else setFailure({ text: result.error, offline: result.offline });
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
					<Empty>{filter === "needs-you" ? "Nothing is waiting on you." : "Nothing has run lately. Chats that work on the PC, their subagents and automation runs show here."}</Empty>
				) : null}
				<ul>
					{rows.map((row) => (
						<Row key={row.key} row={row} onOpen={open} />
					))}
				</ul>

				<SectionTitle>Automations</SectionTitle>
				{runs.error ? <ErrorLine text={runs.error.text} offline={runs.error.offline} /> : null}
				{failure ? <ErrorLine text={failure.text} offline={failure.offline} /> : null}
				{runs.data && runs.data.jobs.length === 0 ? <Empty>No jobs on the runner.</Empty> : null}
				<ul>
					{runs.data?.jobs.map((job) => (
						<li key={job.id} className="flex items-center gap-2 border-b border-border py-2">
							<div className="min-w-0 flex-1">
								<p className="truncate text-[17px]">{job.name}</p>
								<p className="font-mono text-[12px] text-muted">
									{job.engine === "claude" ? "Claude" : "Antigravity"} · {job.schedule || "manual"}
									{job.enabled ? "" : " · off"}
								</p>
							</div>
							<button type="button" disabled={starting !== null} onClick={() => void runNow(job)} className="btn-hot h-11 min-w-24 px-3 font-display text-[18px] tracking-wider">
								{starting === job.id ? "…" : "Run now"}
							</button>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}
