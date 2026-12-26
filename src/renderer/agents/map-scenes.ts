import { childrenOf, visibleRoots, type AgentNode, type AgentTree } from "./tree.ts";

/**
 * What the live map draws, worked out from the tree: one scene per chat, with
 * the agents that work for it. A Teez Orchestrator's workers are chats of
 * their own, so the tree lists them as separate roots; here they join the
 * scene of the chat that started them. The tree itself is left as it is.
 */

/** Which chat each worker belongs to: the worker's root id → its orchestrator's root id. */
export type LeadLookup = Readonly<Record<string, string>>;

export type MapAgent = {
	readonly node: AgentNode;
	/** The node's title, without the prefix the tree needs to tell a worker from a chat. */
	readonly title: string;
	readonly children: readonly MapAgent[];
};

export type MapScene = {
	readonly root: AgentNode;
	readonly agents: readonly MapAgent[];
	/** Finished agents left out so the working ones have room; the tree still lists them. */
	readonly hidden: number;
};

/** What a link is doing: work going out, a result coming back, or nothing. */
export type LinkFlow = "out" | "back" | "still";

/** How long a finished agent's link shows it reporting back. */
export const REPORT_BACK_MS = 6000;
/** A scene keeps its newest finished agents; everything that still works is always drawn. */
export const MAX_FINISHED_SHOWN = 6;
/** App.tsx puts this before a worker's title; in the map its link already says so. */
const WORKER_PREFIX = "TeezAI › ";

export function linkFlow(node: AgentNode, now: number): LinkFlow {
	if (node.status === "running") return "out";
	// A cancelled agent was stopped: it has nothing to report.
	if (node.status === "cancelled" || node.endedAt === null) return "still";
	return now - node.endedAt < REPORT_BACK_MS ? "back" : "still";
}

/** Whether any agent finished so recently that its link still moves, so the clock keeps ticking for it. */
export function anyReporting(tree: AgentTree, now: number): boolean {
	return tree.order.some((id) => {
		const node = tree.nodes[id];
		return node !== undefined && linkFlow(node, now) === "back";
	});
}

/** The chat at the top of `id`'s chain of orchestrators; `id` itself when it has none (or the chain goes round). */
function topOf(tree: AgentTree, leadOf: LeadLookup, id: string): string {
	const seen = new Set([id]);
	let top = id;
	for (let next = leadOf[top]; next !== undefined && tree.nodes[next]?.parentId === null; next = leadOf[top]) {
		if (seen.has(next)) return id;
		seen.add(next);
		top = next;
	}
	return top;
}

/** The scenes to draw, newest chat first, their agents in the order they started. */
export function buildScenes(tree: AgentTree, leadOf: LeadLookup, now: number): readonly MapScene[] {
	const started = new Map(tree.order.map((id, index) => [id, index]));
	const children = new Map(Object.entries(childrenOf(tree)).map(([id, kids]) => [id, [...kids]]));
	const tops = new Set<string>();
	const linked = new Set<string>();
	for (const root of visibleRoots(tree, now)) {
		const top = topOf(tree, leadOf, root.id);
		tops.add(top);
		// An orchestrator that finished long ago still belongs under a worker that has not, so walk the whole chain.
		for (let id = root.id; id !== top && !linked.has(id); ) {
			const lead = leadOf[id];
			if (lead === undefined) break;
			linked.add(id);
			children.set(lead, [...(children.get(lead) ?? []), id]);
			id = lead;
		}
	}
	const order = (id: string): number => started.get(id) ?? 0;

	const agentOf = (id: string): MapAgent | null => {
		const node = tree.nodes[id];
		if (!node) return null;
		const title = linked.has(id) && node.title.startsWith(WORKER_PREFIX) ? node.title.slice(WORKER_PREFIX.length) : node.title;
		return { node, title, children: agentsUnder(id) };
	};
	const agentsUnder = (id: string): readonly MapAgent[] =>
		[...(children.get(id) ?? [])]
			.sort((a, b) => order(a) - order(b))
			.map(agentOf)
			.filter((agent): agent is MapAgent => agent !== null);

	const scenes: MapScene[] = [];
	for (const id of tops) {
		const root = tree.nodes[id];
		if (root) scenes.push({ root, ...keepNewest(agentsUnder(id)) });
	}
	return scenes.sort((a, b) => b.root.startedAt - a.root.startedAt);
}

const countAll = (agents: readonly MapAgent[]): number => agents.reduce((sum, agent) => sum + 1 + countAll(agent.children), 0);
const works = (agent: MapAgent): boolean => agent.node.status === "running" || agent.children.some(works);

/** Drops all but the newest finished agents, each with everything under it, never one with something still running. */
function keepNewest(agents: readonly MapAgent[]): { readonly agents: readonly MapAgent[]; readonly hidden: number } {
	const finished: AgentNode[] = [];
	const collect = (agent: MapAgent): void => {
		if (!works(agent)) finished.push(agent.node);
		agent.children.forEach(collect);
	};
	agents.forEach(collect);
	if (finished.length <= MAX_FINISHED_SHOWN) return { agents, hidden: 0 };
	finished.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
	const drop = new Set(finished.slice(MAX_FINISHED_SHOWN).map((node) => node.id));
	const keep = (list: readonly MapAgent[]): readonly MapAgent[] =>
		list.filter((agent) => !drop.has(agent.node.id)).map((agent) => ({ ...agent, children: keep(agent.children) }));
	const kept = keep(agents);
	return { agents: kept, hidden: countAll(agents) - countAll(kept) };
}
