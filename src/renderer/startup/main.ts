import type { StartupBridge } from "../../preload/startup.ts";
import { parseStartupQuery } from "../../shared/startup-experience.ts";
import { StartupPlayer } from "./player.ts";
import { skips } from "./skip.ts";

/** The full-screen startup page. It knows nothing of the app: the main process opens it, and closes it. */

declare global {
	interface Window {
		readonly teezStartup?: StartupBridge;
	}
}

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const still = document.querySelector<HTMLElement>("#still")!;
const request = parseStartupQuery(location.search);
document.documentElement.style.background = request.background;

if (import.meta.env.DEV && new URLSearchParams(location.search).has("lab")) {
	void import("./lab.ts").then((m) => m.openLab(canvas, request));
} else {
	const bridge = window.teezStartup;
	const player = new StartupPlayer(request, canvas, still, {
		playing: () => bridge?.playing(),
		done: (skipped) => bridge?.done({ skipped, frames: player.frames }),
		problem: (message) => bridge?.problem(message),
	});
	const skip = (event: Event): void => {
		if (!skips(event instanceof KeyboardEvent ? event : null, performance.now())) return;
		event.preventDefault();
		player.skip();
	};
	window.addEventListener("keydown", skip);
	window.addEventListener("pointerdown", skip);
	window.addEventListener("resize", () => player.resize());
	window.addEventListener("pagehide", () => player.dispose());
	bridge?.onHold(() => player.hold());
	bridge?.onLeave((milliseconds) => player.leave(milliseconds));
	void player.play();
}
