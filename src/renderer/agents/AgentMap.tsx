import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { useAgentLeads } from "../state/agent-leads.ts";
import { elapsedOf, formatElapsed } from "./AgentCard.tsx";
import { MapBox } from "./MapBox.tsx";
import { MapLink } from "./MapLink.tsx";
import { COMPACT_BELOW, layoutScene } from "./map-layout.ts";
import { buildScenes, linkFlow, type MapAgent, type MapScene } from "./map-scenes.ts";
import type { AgentTree } from "./tree.ts";

/**
 * The Agents view as a live map: every chat with the agents that work for it
 * around it, linked by lines whose arrowheads show who is sending. Chats
 * working alone share rows at the end.
 */

/** A chat on its own takes this much of a row. */
const ALONE_WIDTH = 240;

type SceneProps = {
	readonly now: number;
	readonly selected: string | null;
	readonly onSelect: (id: string) => void;
};

/** The element's width, measured before the first paint and followed from then on. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const measure = (): void => setWidth(element.clientWidth);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return width;
}

export function AgentMap({ tree, onScreen, ...props }: SceneProps & { readonly tree: AgentTree; readonly onScreen: boolean }): React.JSX.Element {
	const { now } = props;
	const leadOf = useAgentLeads((s) => s.leadOf);
	const scenes = useMemo(() => buildScenes(tree, leadOf, now), [tree, leadOf, now]);
	const frame = useRef<HTMLDivElement>(null);
	const width = useWidth(frame);
	const busy = scenes.filter((scene) => scene.agents.length > 0);
	const alone = scenes.filter((scene) => scene.agents.length === 0);
	return (
		<div ref={frame} className={`isolate flex w-full flex-col gap-12 ${onScreen ? "" : "agent-map-paused"}`}>
			{/* A panel that is not laid out yet has no width: nothing to place the boxes by. */}
			{width > 0 ? (
				<>
					{busy.map((scene) => (
						<Scene key={scene.root.id} scene={scene} width={width} compact={width < COMPACT_BELOW} {...props} />
					))}
					{alone.length > 0 ? (
						<div className="flex flex-wrap justify-center gap-x-10 gap-y-8">
							{alone.map((scene) => (
								<Scene key={scene.root.id} scene={scene} width={Math.min(width, ALONE_WIDTH)} compact {...props} />
							))}
						</div>
					) : null}
				</>
			) : null}
		</div>
	);
}

type Drawn = { readonly agent: MapAgent; readonly reportsTo: string };

/** Every agent in the scene, each before its own, with the name of whoever started it. */
function flatten(agents: readonly MapAgent[], reportsTo: string): readonly Drawn[] {
	return agents.flatMap((agent) => [{ agent, reportsTo }, ...flatten(agent.children, agent.title)]);
}

function Scene({
	scene,
	width,
	compact,
	now,
	selected,
	onSelect,
}: SceneProps & { readonly scene: MapScene; readonly width: number; readonly compact: boolean }): React.JSX.Element {
	const layout = useMemo(() => layoutScene(scene, width), [scene, width]);
	const agents = flatten(scene.agents, scene.root.title);
	const byId = new Map(agents.map((drawn) => [drawn.agent.node.id, drawn]));
	const lastWidth = useRef(width);
	const still = lastWidth.current !== width;
	useEffect(() => {
		lastWidth.current = width;
	}, [width]);
	const shared = { compact, still, onSelect };
	const root = scene.root;
	return (
		<section aria-label={`${root.title}: ${agents.length === 0 ? "no agents" : `${agents.length} agent${agents.length === 1 ? "" : "s"}`}`}>
			<div className="relative" style={{ width, height: layout.height }}>
				<AnimatePresence initial={false}>
					{layout.links.map((link) => {
						const node = byId.get(link.id)?.agent.node;
						if (!node) return null;
						return (
							<MapLink key={link.key} d={link.d} length={link.length} portX={link.port.x} portY={link.port.y} status={node.status} flow={linkFlow(node, now)} />
						);
					})}
				</AnimatePresence>
				<ul>
					<MapBox
						{...layout.root}
						{...shared}
						node={root}
						title={root.title}
						reportsTo={null}
						labelHeight={layout.rootLabelHeight}
						elapsed={formatElapsed(elapsedOf(root, now))}
						selected={selected === root.id}
					/>
					<AnimatePresence initial={false}>
						{layout.boxes.map(({ id, ...place }) => {
							const drawn = byId.get(id);
							if (!drawn) return null;
							const { node, title } = drawn.agent;
							return (
								<MapBox
									key={id}
									{...place}
									{...shared}
									node={node}
									title={title}
									reportsTo={drawn.reportsTo}
									labelHeight={layout.labelHeight}
									elapsed={formatElapsed(elapsedOf(node, now))}
									selected={selected === id}
								/>
							);
						})}
					</AnimatePresence>
				</ul>
			</div>
			{scene.hidden > 0 ? (
				<p className="mt-2 text-center font-mono text-[10.5px] text-muted">
					{scene.hidden} more finished {scene.hidden === 1 ? "agent" : "agents"} in the tree
				</p>
			) : null}
		</section>
	);
}
