import type { StartupAnimation } from "../../scene.ts";
import { MochiScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const mochi: StartupAnimation = {
	id: "mochi",
	createScene: (options) => new MochiScene(options),
	sound,
};
