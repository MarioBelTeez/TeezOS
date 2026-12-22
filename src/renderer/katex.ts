import { useEffect, useState } from "react";
import type rehypeKatex from "rehype-katex";

type RehypeKatexPlugin = typeof rehypeKatex;

let cached: RehypeKatexPlugin | null = null;
let loading: Promise<RehypeKatexPlugin> | null = null;

/**
 * Loads `rehype-katex` and its stylesheet once on demand, so KaTeX JS (~270 KB)
 * and its font CSS stay off the startup path until a message or note actually
 * contains math.
 */
export function loadKatex(): Promise<RehypeKatexPlugin> {
	if (cached) return Promise.resolve(cached);
	if (!loading) {
		loading = Promise.all([import("rehype-katex"), import("katex/dist/katex.min.css")]).then(([mod]) => {
			cached = mod.default;
			return cached;
		});
	}
	return loading;
}

/**
 * Returns the `rehype-katex` plugin once loaded, or `null` when `needed` is
 * false (or while the lazy chunk is still loading).
 */
export function useKatexPlugin(needed: boolean): RehypeKatexPlugin | null {
	const [plugin, setPlugin] = useState<RehypeKatexPlugin | null>(() => (needed ? cached : null));

	useEffect(() => {
		if (!needed) return;
		if (cached) {
			setPlugin(() => cached);
			return;
		}
		let active = true;
		void loadKatex().then((loaded) => {
			if (active) setPlugin(() => loaded);
		});
		return () => {
			active = false;
		};
	}, [needed]);

	return needed ? (cached ?? plugin) : null;
}
