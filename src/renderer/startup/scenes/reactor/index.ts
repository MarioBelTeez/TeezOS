import type { StartupAnimation } from "../../scene.ts";
import { ReactorScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const reactor: StartupAnimation = {
	id: "reactor",
	createScene: (options) => new ReactorScene(options),
	sound,
};
