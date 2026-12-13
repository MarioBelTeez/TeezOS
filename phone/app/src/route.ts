/**
 * The app's tabs as paths, so a notification can open a PC chat
 * (`/pc/<id>`), a phone chat (`/chat/<id>`), the server (`/server`) or a run
 * (`/runs/<id>`). The app starts on PC (`/`): the PC's live chats come first.
 * Anything unknown opens PC too.
 */

export type Tab = "chat" | "pc" | "feed" | "server" | "runs";
export type Route = { readonly tab: Tab; readonly id: string | null };

/** Where the app opens. */
export const HOME_TAB: Tab = "pc";

export const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
	{ id: "pc", label: "PC" },
	{ id: "chat", label: "Chat" },
	{ id: "feed", label: "Feed" },
	{ id: "server", label: "Server" },
	{ id: "runs", label: "Runs" },
];

const ID = /^[\w-]{1,80}$/;

export function parseRoute(pathname: string): Route {
	const [first, second] = pathname.split("/").filter(Boolean);
	const tab = TABS.find((t) => t.id === first)?.id ?? HOME_TAB;
	const id = tab === first && second !== undefined && ID.test(second) ? second : null;
	return { tab, id };
}

export function pathFor(route: Route): string {
	if (route.tab === HOME_TAB && route.id === null) return "/";
	return route.id === null ? `/${route.tab}` : `/${route.tab}/${route.id}`;
}
