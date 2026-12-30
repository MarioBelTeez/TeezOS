import type { StartupAnimation } from "../../scene.ts";
import { ResonanceScene } from "./scene.ts";
import sound from "./sound.ogg?inline";

export const resonance: StartupAnimation = {
	id: "resonance",
	createScene: (options) => new ResonanceScene(options),
	sound,
};
