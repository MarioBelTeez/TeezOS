import type { StartupAnimation } from "../../scene.ts";
import { GenesisScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const genesis: StartupAnimation = {
	id: "genesis",
	createScene: (options) => new GenesisScene(options),
	sound,
};
