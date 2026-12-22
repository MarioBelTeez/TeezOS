import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PushBanner } from "./components/PushBanner.tsx";
import { parseRoute, pathFor, TABS, type Route, type Tab } from "./route.ts";
import { Chat } from "./screens/Chat.tsx";
import { Feed } from "./screens/Feed.tsx";
import { Pc } from "./screens/Pc.tsx";
import { Runs } from "./screens/Runs.tsx";
import { Server } from "./screens/Server.tsx";
import { isTyping, shellLayout } from "./viewport.ts";

/**
 * The shell: five screens under a bottom tab bar (PC · Chat · Feed · Server ·
 * Runs), opening on PC. Screens stay mounted when hidden, so a chat keeps
 * its stream and a half-typed draft while the user looks at the server.
 */

/**
 * The shell fills the screen, and with the keyboard up follows the visual
 * viewport so the composer stays in view (viewport.ts says why it does not
 * simply trust the viewport's height).
 */
function useKeyboardAwareHeight(): void {
	useEffect(() => {
		const viewport = window.visualViewport;
		if (!viewport) return;
		const root = document.documentElement;
		const standaloneQuery = window.matchMedia("(display-mode: standalone)");
		const landscapeQuery = window.matchMedia("(orientation: landscape)");
		const update = (): void => {
			const layout = shellLayout({
				visualHeight: viewport.height,
				innerHeight: window.innerHeight,
				innerWidth: window.innerWidth,
				screenWidth: window.screen.width,
				screenHeight: window.screen.height,
				standalone: standaloneQuery.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
				landscape: landscapeQuery.matches,
				typing: isTyping(document.activeElement),
			});
			// CSSOM, not a style attribute: allowed under the server's CSP.
			if (layout.height === null) root.style.removeProperty("--app-height");
			else root.style.setProperty("--app-height", `${layout.height}px`);
			root.classList.toggle("keyboard-open", layout.keyboard);
			if (viewport.offsetTop > 0) window.scrollTo(0, 0);
		};
		// Focus moves before the keyboard has finished opening or closing: look again once it has.
		let settle: ReturnType<typeof setTimeout> | null = null;
		const soon = (): void => {
			update();
			if (settle) clearTimeout(settle);
			settle = setTimeout(update, 350);
		};
		update();
		viewport.addEventListener("resize", update);
		viewport.addEventListener("scroll", update);
		window.addEventListener("orientationchange", soon);
		document.addEventListener("focusin", soon);
		document.addEventListener("focusout", soon);
		return () => {
			if (settle) clearTimeout(settle);
			viewport.removeEventListener("resize", update);
			viewport.removeEventListener("scroll", update);
			window.removeEventListener("orientationchange", soon);
			document.removeEventListener("focusin", soon);
			document.removeEventListener("focusout", soon);
		};
	}, []);
}

export function App(): ReactNode {
	const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname));
	useKeyboardAwareHeight();

	const go = useCallback((next: Route) => {
		const path = pathFor(next);
		if (path !== location.pathname) history.pushState(null, "", path);
		setRoute(next);
	}, []);

	useEffect(() => {
		const onPop = (): void => setRoute(parseRoute(location.pathname));
		window.addEventListener("popstate", onPop);
		// A tapped notification while the app is open: the service worker says where to go.
		const onMessage = (event: MessageEvent<unknown>): void => {
			// parseRoute only ever yields one of the app's own routes, whatever the url says.
			const data = event.data as { type?: unknown; url?: unknown } | null;
			if (data?.type === "open" && typeof data.url === "string") go(parseRoute(data.url));
		};
		navigator.serviceWorker?.addEventListener("message", onMessage);
		return () => {
			window.removeEventListener("popstate", onPop);
			navigator.serviceWorker?.removeEventListener("message", onMessage);
		};
	}, [go]);

	const show = (tab: Tab): string => (route.tab === tab ? "flex" : "hidden");
	return (
		<div className="app-shell flex flex-col">
			<main className="relative min-h-0 flex-1">
				<div className={`${show("chat")} absolute inset-0 flex-col`}>
					<Chat active={route.tab === "chat"} routeId={route.tab === "chat" ? route.id : null} onRoute={(id) => go({ tab: "chat", id })} />
				</div>
				<div className={`${show("pc")} absolute inset-0 flex-col`}>
					<Pc active={route.tab === "pc"} routeId={route.tab === "pc" ? route.id : null} onRoute={(id) => go({ tab: "pc", id })} />
				</div>
				<div className={`${show("feed")} absolute inset-0 flex-col`}>
					<Feed active={route.tab === "feed"} />
				</div>
				<div className={`${show("server")} absolute inset-0 flex-col`}>
					<Server active={route.tab === "server"} />
				</div>
				<div className={`${show("runs")} absolute inset-0 flex-col`}>
					<Runs active={route.tab === "runs"} runId={route.tab === "runs" ? route.id : null} onRun={(id) => go({ tab: "runs", id })} />
				</div>
			</main>
			{/* Above the tab bar rather than the top: the status bar owns the top inset. */}
			<PushBanner />
			<nav aria-label="Tabs" className="tab-bar glass flex shrink-0 border-t border-border">
				{TABS.map((tab) => (
					<button
						key={tab.id}
						type="button"
						aria-current={route.tab === tab.id ? "page" : undefined}
						onClick={() => go({ tab: tab.id, id: null })}
						className={`h-12 flex-1 font-display text-[20px] tracking-wider ${route.tab === tab.id ? "tab-active" : "text-muted"}`}
					>
						{tab.label}
					</button>
				))}
			</nav>
		</div>
	);
}
