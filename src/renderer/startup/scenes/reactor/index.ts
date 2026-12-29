import type { StartupAnimation } from "../../scene.ts";
import { ReactorScene } from "./scene.ts";
import { writeReactorSound } from "./sound.ts";

export const reactor: StartupAnimation = {
	id: "reactor",
	soundSeconds: 5.7,
	createScene: (options) => new ReactorScene(options),
	writeSound: writeReactorSound,
};
