import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { usePanelWindow } from "../shell/panel-window.ts";

/** What the Agents view needs to know about the panel it is in: how large, how sharp, and whether anyone can see it. */

export type PanelSize = { readonly width: number; readonly height: number };

/** The element's width and the height of the panel it scrolls in, measured before the first paint and followed from then on. */
export function usePanelSize(ref: React.RefObject<HTMLElement | null>): PanelSize {
	const win = usePanelWindow();
	const [size, setSize] = useState<PanelSize>({ width: 0, height: 0 });
	useLayoutEffect(() => {
		const element = ref.current;
		const panel = element?.parentElement;
		if (!element || !panel) return;
		const measure = (): void => {
			const { paddingTop, paddingBottom } = win.getComputedStyle(panel);
			const next = { width: element.clientWidth, height: panel.clientHeight - Number.parseFloat(paddingTop) - Number.parseFloat(paddingBottom) };
			setSize((old) => (old.width === next.width && old.height === next.height ? old : next));
		};
		measure();
		const observer = new win.ResizeObserver(measure);
		observer.observe(element);
		observer.observe(panel);
		return () => observer.disconnect();
	}, [ref, win]);
	return size;
}

/** Tells when the window moves to a display with another scale, or the page is zoomed. */
function followRatio(win: Window, onChange: () => void): () => void {
	let media: MediaQueryList | null = null;
	const watch = (): void => {
		media?.removeEventListener("change", changed);
		media = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`);
		media.addEventListener("change", changed);
	};
	const changed = (): void => {
		watch();
		onChange();
	};
	watch();
	return () => media?.removeEventListener("change", changed);
}

/** Screen pixels to a CSS pixel: 1.5 on a display set to 150 %. */
export function usePixelRatio(): number {
	const win = usePanelWindow();
	const follow = useCallback((onChange: () => void) => followRatio(win, onChange), [win]);
	return useSyncExternalStore(follow, () => win.devicePixelRatio);
}

/** Whether the element is scrolled into view; `before` until that has been measured. */
export function useInView(ref: React.RefObject<HTMLElement | null>, before: boolean): boolean {
	const win = usePanelWindow();
	const [inView, setInView] = useState(before);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		const observer = new win.IntersectionObserver((entries) => {
			const last = entries.at(-1);
			if (last) setInView(last.isIntersecting);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref, win]);
	return inView;
}

/** On screen: the panel is the visible tab of its group and the window is not minimised. */
export function useOnScreen(ref: React.RefObject<HTMLElement | null>): boolean {
	const inView = useInView(ref, false);
	const win = usePanelWindow();
	const [pageVisible, setPageVisible] = useState(() => win.document.visibilityState === "visible");
	useEffect(() => {
		const onVisibility = (): void => setPageVisible(win.document.visibilityState === "visible");
		onVisibility();
		win.document.addEventListener("visibilitychange", onVisibility);
		return () => win.document.removeEventListener("visibilitychange", onVisibility);
	}, [win]);
	return inView && pageVisible;
}
