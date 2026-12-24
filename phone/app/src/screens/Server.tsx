import { useState, type ReactNode } from "react";
import type { Job, Run } from "../../../../runner/src/types.ts";
import { runRows } from "../agents-view.ts";
import { postJson } from "../api.ts";
import { RunDetail } from "./RunDetail.tsx";
import type { ServerOverview } from "../../../../src/main/proxmox/overview.ts";
import type { Snapshot } from "../../../../src/main/proxmox/watch.ts";
import { PullHint, Dot, Empty, ErrorLine, Panel, ScreenHeader, SectionTitle } from "../components/ui.tsx";
import { usePullToRefresh, useResource } from "../components/hooks.ts";
import { ago, bytes, duration, percent } from "../format.ts";

/**
 * The home server at a glance, read-only: guests, UPS, pools, disks and
 * backups. Pull down to refresh; there are deliberately no action buttons on
 * the machine itself. The automations that run on it (the runner's jobs and
 * their recent runs, with Run now) sit at the top, folded away until opened:
 * they moved here from the Agents tab in 1.1.2, which is about the PC's agents.
 * A run opens its live log (`/server/<run id>`).
 */

type ServerData = { snapshot: Snapshot; overview: ServerOverview };

const REFRESH_MS = 30_000;
const WARN_PERCENT = 85;

function Meter({ used, total }: { used: number; total: number }): ReactNode {
	const value = percent(used, total);
	return <progress className={`meter ${value >= WARN_PERCENT ? "warn" : ""}`} max={100} value={value} aria-label={`${value}% used`} />;
}

function Row({ children }: { children: ReactNode }): ReactNode {
	return <li className="flex items-center gap-2 border-b border-border py-2 text-[16px]">{children}</li>;
}

function Node({ overview, reachable }: { overview: ServerOverview; reachable: boolean }): ReactNode {
	const { status } = overview;
	return (
		<Panel className="mt-3">
			<div className="flex items-center gap-2">
				<Dot tone={reachable ? "ok" : "bad"} />
				<span className="font-display text-[22px] tracking-wider">{overview.node}</span>
				<span className="ml-auto font-mono text-[12px] text-muted">up {duration(status.uptime)}</span>
			</div>
			<div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[13px]">
				<span>CPU {Math.round(status.cpu * 100)}%</span>
				<span>
					RAM {bytes(status.memory.used)} / {bytes(status.memory.total)}
				</span>
			</div>
			<div className="mt-2">
				<Meter used={status.memory.used} total={status.memory.total} />
			</div>
		</Panel>
	);
}

function Ups({ ups }: { ups: ServerOverview["ups"] }): ReactNode {
	if (!ups) return <Empty>No UPS reported.</Empty>;
	const onBattery = /\bOB\b/.test(ups.status);
	return (
		<Panel>
			<div className="flex items-center gap-2">
				<Dot tone={onBattery ? "warn" : "ok"} />
				<span className="text-[17px]">{onBattery ? "On battery" : "On mains"}</span>
				<span className="ml-auto font-mono text-[12px] text-muted">{ups.model}</span>
			</div>
			<div className="mt-1 grid grid-cols-3 font-mono text-[13px]">
				<span>{ups.charge ?? "–"}% charge</span>
				<span>{ups.runtimeSeconds === null ? "–" : duration(ups.runtimeSeconds)} left</span>
				<span>{ups.load ?? "–"}% load</span>
			</div>
		</Panel>
	);
}

type RunsData = { jobs: Job[]; runs: Run[] };
const RUNS_MS = 10_000;

/** The runner's jobs and recent runs, folded: one line says how many and whether one is running. */
function Automations({ runs, onOpen, onStarted }: { runs: ReturnType<typeof useResource<RunsData>>; onOpen: (runId: string) => void; onStarted: (runId: string) => void }): ReactNode {
	const [open, setOpen] = useState(false);
	const [starting, setStarting] = useState<string | null>(null);
	const [failure, setFailure] = useState<{ text: string; offline: boolean } | null>(null);
	const jobs = runs.data?.jobs ?? [];
	const rows = runRows(runs.data?.runs ?? [], Date.now());
	const running = (runs.data?.runs ?? []).filter((run) => run.status === "running").length;
	const runNow = async (job: Job): Promise<void> => {
		setStarting(job.id);
		const result = await postJson<Run>(`/api/jobs/${job.id}/run`, {});
		setStarting(null);
		if (result.ok) onStarted(result.data.id);
		else setFailure({ text: result.error, offline: result.offline });
	};
	return (
		<div className="mt-3">
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 border border-border px-3 text-left active:bg-surface-2">
				<span className="font-display flex-1 text-[20px] tracking-wider">{open ? "▾" : "▸"} Automations</span>
				<span className="font-mono text-[12px] text-muted">
					{runs.data ? `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}${running > 0 ? ` · ${running} running` : ""}` : runs.error ? "unavailable" : "…"}
				</span>
			</button>
			{open ? (
				<div className="border-x border-b border-border px-3 pb-2">
					{runs.error ? <ErrorLine text={runs.error.text} offline={runs.error.offline} /> : null}
					{failure ? <ErrorLine text={failure.text} offline={failure.offline} /> : null}
					{runs.data && jobs.length === 0 ? <Empty>No jobs on the runner.</Empty> : null}
					<ul>
						{jobs.map((job) => (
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
					{rows.length > 0 ? <p className="mt-3 mb-1 font-mono text-[12px] text-muted">Recent runs</p> : null}
					<ul>
						{rows.map((run) => (
							<li key={run.id}>
								<button type="button" onClick={() => onOpen(run.id)} className="flex min-h-12 w-full items-start gap-2.5 border-b border-border py-2 text-left active:bg-surface-2">
									<span className="pt-2">
										<Dot tone={run.tone} />
									</span>
									<span className="min-w-0 flex-1">
										<span className="flex items-baseline gap-2">
											<span className="min-w-0 flex-1 truncate text-[16px]">{run.title}</span>
											<span className="shrink-0 font-mono text-[12px] text-muted">{run.status}</span>
										</span>
										<span className="block truncate font-mono text-[12px] text-muted">{run.detail}</span>
										{run.current ? <span className="block truncate font-mono text-[12px] text-text/80">{run.current}</span> : null}
									</span>
								</button>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}

export function Server({ active, routeId, onRoute }: { active: boolean; routeId: string | null; onRoute: (id: string | null) => void }): ReactNode {
	const listing = active && routeId === null;
	const server = useResource<ServerData>("/api/server", listing, REFRESH_MS);
	const runs = useResource<RunsData>("/api/runs", active, RUNS_MS);
	const pull = usePullToRefresh(() => Promise.all([server.reload(), runs.reload()]));
	const data = server.data;
	if (routeId !== null) {
		const run = runs.data?.runs.find((r) => r.id === routeId);
		const job = runs.data?.jobs.find((j) => j.id === run?.jobId) ?? null;
		return <RunDetail runId={routeId} job={job} active={active} onBack={() => onRoute(null)} />;
	}
	return (
		<section className="flex h-full flex-col">
			<ScreenHeader title="Server" />
			<div className="scroll-y safe-x min-h-0 flex-1 pb-6" {...pull.handlers}>
				<PullHint state={pull.state} />
				<Automations runs={runs} onOpen={(id) => onRoute(id)} onStarted={(id) => onRoute(id)} />
				{server.error ? <ErrorLine text={server.error.text} offline={server.error.offline} /> : null}
				{!data && !server.error ? <Empty>Loading…</Empty> : null}
				{data ? (
					<>
						<Node overview={data.overview} reachable={data.snapshot.reachable} />
						<SectionTitle>Guests</SectionTitle>
						<ul>
							{data.overview.guests.map((guest) => (
								<Row key={guest.vmid}>
									<Dot tone={guest.status === "running" ? "ok" : "idle"} />
									<span className="min-w-0 flex-1 truncate">{guest.name}</span>
									<span className="font-mono text-[12px] text-muted">
										{guest.type === "lxc" ? "CT" : "VM"} {guest.vmid} · {guest.status === "running" ? `${Math.round(guest.cpu * 100)}% · ${bytes(guest.mem)}` : guest.status}
									</span>
								</Row>
							))}
						</ul>
						<SectionTitle>UPS</SectionTitle>
						<Ups ups={data.overview.ups} />
						<SectionTitle>Pools</SectionTitle>
						{data.overview.zfs.length === 0 ? <Empty>No ZFS pools.</Empty> : null}
						<ul>
							{data.overview.zfs.map((pool) => (
								<li key={pool.name} className="border-b border-border py-2">
									<div className="flex items-center gap-2 text-[16px]">
										<Dot tone={pool.health === "ONLINE" ? "ok" : "bad"} />
										<span className="flex-1">{pool.name}</span>
										<span className="font-mono text-[12px] text-muted">
											{pool.health} · {bytes(pool.alloc)} / {bytes(pool.size)}
										</span>
									</div>
									<Meter used={pool.alloc} total={pool.size} />
								</li>
							))}
						</ul>
						<SectionTitle>Disks</SectionTitle>
						<ul>
							{data.overview.storage.map((store) => (
								<li key={store.storage} className="border-b border-border py-2">
									<div className="flex items-center gap-2 text-[16px]">
										<Dot tone={store.active ? "ok" : "idle"} />
										<span className="flex-1">{store.storage}</span>
										<span className="font-mono text-[12px] text-muted">
											{percent(store.used, store.total)}% · {bytes(store.used)} / {bytes(store.total)}
										</span>
									</div>
									<Meter used={store.used} total={store.total} />
								</li>
							))}
						</ul>
						<SectionTitle>Backups</SectionTitle>
						{data.overview.backupJobs.map((job) => (
							<p key={job.id} className="font-mono text-[13px] text-muted">
								{job.enabled ? "" : "(off) "}
								{job.schedule} → {job.storage}
								{job["next-run"] ? ` · next ${new Date(job["next-run"] * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
							</p>
						))}
						{data.overview.backups.length === 0 ? <Empty>No backups found.</Empty> : null}
						<ul>
							{data.overview.backups.slice(0, 15).map((backup) => (
								<Row key={backup.volid}>
									<span className="flex-1 truncate">{backup.vmid === undefined ? backup.volid : `Guest ${backup.vmid}`}</span>
									<span className="font-mono text-[12px] text-muted">
										{bytes(backup.size)} · {ago(backup.ctime * 1000)}
									</span>
								</Row>
							))}
						</ul>
						<p className="mt-4 text-center font-mono text-[11px] text-muted">Read {ago(data.overview.fetchedAt)} · pull down to refresh</p>
					</>
				) : null}
			</div>
		</section>
	);
}
