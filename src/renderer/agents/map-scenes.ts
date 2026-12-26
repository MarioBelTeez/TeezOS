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

/** A scene keeps its newest finished agents; everything that still works is always drawn. */
export const MAX_FINISHED_SHOWN = 12;
/** App.tsx puts this before a worker's title; in the map its place already says so. */
const WORKER_PREFIX = "TeezAI › ";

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

// Leave time for the result handoff, then let the stage play its exit.
const onMap = (node: AgentNode, now: number): boolean => node.endedAt === null || now - node.endedAt < 2400;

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

	// A failure stays in sight until the turn it happened in is over; it would be easy to miss in the time a result takes to leave.
	const stays = (node: AgentNode, turnStart: number): boolean => onMap(node, now) || (node.status === "failed" && (node.endedAt ?? 0) >= turnStart);

	const agentOf = (id: string, turnStart: number): MapAgent | null => {
		const node = tree.nodes[id];
		if (!node) return null;
		const title = linked.has(id) && node.title.startsWith(WORKER_PREFIX) ? node.title.slice(WORKER_PREFIX.length) : node.title;
		const nested = agentsUnder(id, turnStart);
		return nested.length || stays(node, turnStart) ? { node, title, children: nested } : null;
	};
	const agentsUnder = (id: string, turnStart: number): readonly MapAgent[] =>
		[...(children.get(id) ?? [])]
			.sort((a, b) => order(a) - order(b))
			.map((agent) => agentOf(agent, turnStart))
			.filter((agent): agent is MapAgent => agent !== null);

	const scenes: MapScene[] = [];
	for (const id of tops) {
		const root = tree.nodes[id];
		const agents = agentsUnder(id, root?.status === "running" ? root.startedAt : Infinity);
		if (root && (agents.length || onMap(root, now))) scenes.push({ root, ...keepNewest(agents) });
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
