import { useContext, useSyncExternalStore } from "react";
import { MotionConfigContext } from "framer-motion";
import { create } from "zustand";

/** How the stages play. Only the demo (../demo) changes this: it can slow them down, stop them or try them without movement. */
type PaceState = {
	/** 1 is real time, 0 stands still. */
	readonly rate: number;
	/** Null: as the user's system asks for. */
	readonly reduced: boolean | null;
};

export const usePace = create<PaceState>(() => ({ rate: 1, reduced: null }));

const QUERY = "(prefers-reduced-motion: reduce)";

function follow(onChange: () => void): () => void {
	const media = matchMedia(QUERY);
	media.addEventListener("change", onChange);
	return () => media.removeEventListener("change", onChange);
}

/** Whether nothing may move: what the user asked their system for, or what the app's MotionConfig says. */
export function useStill(): boolean {
	const { reducedMotion } = useContext(MotionConfigContext);
	const asked = useSyncExternalStore(follow, () => matchMedia(QUERY).matches);
	const demo = usePace((s) => s.reduced);
	return demo ?? (reducedMotion === "always" || (reducedMotion !== "never" && asked));
}
