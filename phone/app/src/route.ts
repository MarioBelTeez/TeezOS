/**
 * The app's tabs as paths, so a notification can open a PC chat
 * (`/pc/<id>`), a phone chat (`/chat/<id>`), the server (`/server`) or an
 * automation run (`/server/<run id>`; `/agents/<run id>` from notifications before 1.1.2 still works). The app starts on PC (`/`): the PC's
 * live chats come first. Anything unknown opens PC too; `/runs/...` (the
 * Runs tab before Agents took it in) opens Agents.
 */

export type Tab = "chat" | "pc" | "agents" | "feed" | "server";
export type Route = { readonly tab: Tab; readonly id: string | null };

/** Where the app opens. */
export const HOME_TAB: Tab = "pc";

export const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
	{ id: "pc", label: "PC" },
	{ id: "chat", label: "Chat" },
	{ id: "agents", label: "Agents" },
	{ id: "feed", label: "Feed" },
	{ id: "server", label: "Server" },
];

/** Old paths still opened by notifications sent before the change. */
const ALIASES: Readonly<Record<string, Tab>> = { runs: "agents" };

const ID = /^[\w-]{1,80}$/;

export function parseRoute(pathname: string): Route {
	const [first, second] = pathname.split("/").filter(Boolean);
	const named = (first !== undefined ? ALIASES[first] : undefined) ?? TABS.find((t) => t.id === first)?.id;
	const tab = named ?? HOME_TAB;
	const id = named !== undefined && second !== undefined && ID.test(second) ? second : null;
	return { tab, id };
}

export function pathFor(route: Route): string {
	if (route.tab === HOME_TAB && route.id === null) return "/";
	return route.id === null ? `/${route.tab}` : `/${route.tab}/${route.id}`;
}
