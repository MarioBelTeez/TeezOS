import type { StartupAnimationId } from "../../shared/startup-experience.ts";
import type { StartupAnimation } from "./scene.ts";

/** Each animation is its own chunk: only the one that plays is read from disk. */
const LOADERS: Readonly<Record<StartupAnimationId, () => Promise<StartupAnimation>>> = {
	genesis: () => import("./scenes/genesis/index.ts").then((m) => m.genesis),
	reactor: () => import("./scenes/reactor/index.ts").then((m) => m.reactor),
};

export const loadAnimation = (id: StartupAnimationId): Promise<StartupAnimation> => LOADERS[id]();
