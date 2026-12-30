import type { StartupAnimation } from "../../scene.ts";
import { OverdriveScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const overdrive: StartupAnimation = {
	id: "overdrive",
	createScene: (options) => new OverdriveScene(options),
	sound,
};
