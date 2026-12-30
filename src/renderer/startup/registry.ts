import type { StartupAnimationId } from "../../shared/startup-experience.ts";
import type { StartupAnimation } from "./scene.ts";

/** Each animation is its own chunk: only the one that plays is read from disk. */
const LOADERS: Readonly<Record<StartupAnimationId, () => Promise<StartupAnimation>>> = {
	genesis: () => import("./scenes/genesis/index.ts").then((m) => m.genesis),
	reactor: () => import("./scenes/reactor/index.ts").then((m) => m.reactor),
	singularity: () => import("./scenes/singularity/index.ts").then((m) => m.singularity),
	resonance: () => import("./scenes/resonance/index.ts").then((m) => m.resonance),
	overdrive: () => import("./scenes/overdrive/index.ts").then((m) => m.overdrive),
	mochi: () => import("./scenes/mochi/index.ts").then((m) => m.mochi),
};

export const loadAnimation = (id: StartupAnimationId): Promise<StartupAnimation> => LOADERS[id]();
