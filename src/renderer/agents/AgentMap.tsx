import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef } from "react";
import { useAgentAsks } from "../state/agent-asks.ts";
import { useAgentLeads } from "../state/agent-leads.ts";
import { buildScenes } from "./map-scenes.ts";
import type { AgentTree } from "./tree.ts";
import { usePanelSize, usePixelRatio } from "./use-panel.ts";
import { membersOf, type Member } from "./world/members.ts";
import { useStill } from "./world/pace.ts";
import { WorldStage } from "./world/WorldStage.tsx";

/**
 * The Agents view as a live map: a small world where every agent is a
 * character that acts out what it is really doing. Each chat with agents has
 * a stage of its own; chats working alone share one at the end.
 */

/** Left for the chats working alone when a stage shares the panel with them. */
const ROW_HEIGHT = 210;
/** One of several stages is at least this high. */
const STAGE_HEIGHT = 380;

/** The last look at the tree: a new stage picks up from there, so an agent that has just started is seen arriving. */
type LastLook = { readonly tree: AgentTree; readonly members: ReadonlyMap<string, Member> };

export function AgentMap({
	tree,
	onScreen,
	now,
	selected,
	onSelect,
}: {
	readonly tree: AgentTree;
	readonly onScreen: boolean;
	readonly now: number;
	readonly selected: string | null;
	readonly onSelect: (id: string) => void;
}): React.JSX.Element {
	const leadOf = useAgentLeads((s) => s.leadOf);
	const asking = useAgentAsks((s) => s.asking);
	const scenes = useMemo(() => buildScenes(tree, leadOf, now).map(membersOf), [tree, leadOf, now]);
	const frame = useRef<HTMLDivElement>(null);
	const { width, height } = usePanelSize(frame);
	const ratio = usePixelRatio();
	const still = useStill();

	const last = useRef<LastLook | null>(null);
	const before = last.current;
	const known = useMemo(() => (id: string): boolean => before?.tree.nodes[id] !== undefined, [before]);
	useEffect(() => {
		last.current = { tree, members: new Map(scenes.flatMap(({ members }) => members.map((member) => [member.id, member]))) };
	}, [tree, scenes]);

	const teams = scenes.filter(({ members }) => members.length > 1);
	const alone = useMemo(() => scenes.filter(({ members }) => members.length === 1).flatMap(({ members }) => members), [scenes]);
	const teamHeight = teams.length === 1 && alone.length > 0 ? Math.max(height * 0.6, height - ROW_HEIGHT) : height;
	const least = teams.length === 1 ? teamHeight : Math.min(teamHeight, STAGE_HEIGHT);
	const panel = useMemo(() => ({ width, height: teamHeight, least, ratio }), [width, teamHeight, least, ratio]);
	const startOf = (members: readonly Member[]): readonly Member[] | null =>
		before && members.flatMap((member) => {
			const old = before.members.get(member.id);
			// A chat that starts its first agent becomes an orchestrator, and makes its entrance as one.
			return old && old.leads === member.leads ? [{ ...old, parentId: member.parentId }] : [];
		});
	const shared = { asking, known, onScreen, still, now, selected, onSelect, panel };
	return (
		<div ref={frame} className="isolate flex min-h-full w-full flex-col justify-center gap-10">
			{/* A panel that is not laid out yet has no width: nowhere to stand. */}
			{width > 0 ? (
				<AnimatePresence initial={false} mode="popLayout">
					{scenes.length === 0 ? (
						<div key="empty" className="flex flex-col items-center gap-2 text-center font-mono text-[11px] text-muted">
							<p>No agents running right now.</p>
							<button
								type="button"
								onClick={() => import("../state/settings.ts").then((m) => m.useSettings.getState().setModules({ agents: { layout: "tree" } }))}
								className="cut-corner cursor-pointer border border-border bg-surface px-3 py-1 font-condensed text-xs uppercase tracking-wider text-text hover:border-red/60"
							>
								View recent runs in Tree
							</button>
						</div>
					) : null}
					{teams.map(({ members, hidden }) => {
						const [root] = members;
						if (!root) return null;
						const count = members.length - 1 + hidden;
						return (
							<motion.div key={root.id} exit={{ opacity: 0, y: -14 }} transition={{ duration: still ? 0 : 0.36 }}>
								<WorldStage {...shared} members={members} hidden={hidden} shape="team" label={`${root.title}: ${count} agent${count === 1 ? "" : "s"}`} start={startOf(members)} />
							</motion.div>
						);
					})}
					{alone.length > 0 ? <motion.div key="solo" exit={{ opacity: 0, y: -14 }} transition={{ duration: still ? 0 : 0.36 }}><WorldStage {...shared} members={alone} hidden={0} shape="row" label="Chats without agents" start={startOf(alone)} /></motion.div> : null}
				</AnimatePresence>
			) : null}
		</div>
	);
}
