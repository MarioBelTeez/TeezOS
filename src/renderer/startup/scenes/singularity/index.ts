import type { StartupAnimation } from "../../scene.ts";
import { SingularityScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const singularity: StartupAnimation = {
	id: "singularity",
	createScene: (options) => new SingularityScene(options),
	sound,
};
