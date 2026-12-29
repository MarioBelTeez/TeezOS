import type { StartupAnimation } from "../../scene.ts";
import { GenesisScene } from "./scene.ts";
import { writeGenesisSound } from "./sound.ts";

export const genesis: StartupAnimation = {
	id: "genesis",
	soundSeconds: 4.6,
	createScene: (options) => new GenesisScene(options),
	writeSound: writeGenesisSound,
};
