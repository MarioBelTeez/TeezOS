import type { AgentNode } from "../tree.ts";
import type { MapAgent, MapScene } from "../map-scenes.ts";

/**
 * Who stands on a stage of the live map: a scene as a flat list, each agent
 * after whoever started it. A stage has room for twelve agents; the working
 * ones come first and the rest are only counted, the tree lists them all.
 */

export type Member = {
	readonly id: string;
	/** Who started it, always someone on the same stage; null for the chat itself. */
	readonly parentId: string | null;
	/** Older event streams have no list of in-flight tools. */
	readonly node: AgentNode & { readonly activeTools?: Readonly<Record<string, string>> };
	readonly title: string;
	/** A chat with agents of its own: the big one in the middle. */
	readonly leads: boolean;
};

export type Members = {
	readonly members: readonly Member[];
	/** Agents that are only in the tree. */
	readonly hidden: number;
};

export const MAX_AGENTS_ON_STAGE = 12;

export function membersOf(scene: MapScene): Members {
	const root: Member = { id: scene.root.id, parentId: null, node: scene.root, title: scene.root.title, leads: scene.agents.length > 0 };
	const all: Member[] = [];
	const collect = (agents: readonly MapAgent[], parentId: string): void => {
		for (const agent of agents) {
			all.push({ id: agent.node.id, parentId, node: agent.node, title: agent.title, leads: false });
			collect(agent.children, agent.node.id);
		}
	};
	collect(scene.agents, root.id);
	if (all.length <= MAX_AGENTS_ON_STAGE) return { members: [root, ...all], hidden: scene.hidden };

	const parentOf = new Map(all.map((member) => [member.id, member.parentId]));
	const rank = (member: Member): number => (member.node.status === "running" ? 0 : 1);
	const keep = new Set<string>();
	// Working ones in the order they started, then the latest to finish.
	for (const member of [...all].sort((a, b) => rank(a) - rank(b) || (b.node.endedAt ?? 0) - (a.node.endedAt ?? 0))) {
		// Nobody stands there without whoever started it.
		const line: string[] = [];
		for (let id: string | null | undefined = member.id; id && id !== root.id && !keep.has(id); id = parentOf.get(id)) line.push(id);
		if (keep.size + line.length <= MAX_AGENTS_ON_STAGE) for (const id of line) keep.add(id);
	}
	return { members: [root, ...all.filter((member) => keep.has(member.id))], hidden: scene.hidden + all.length - keep.size };
}
