/**
 * What the service worker does with a push and with a tap on its
 * notification, kept pure so it is tested without a browser. The server
 * sends `{ title, body, url, tag }` (phone/server/src/push.ts). A tap only
 * ever opens a path on this origin: a payload naming another site, a
 * protocol-relative `//host` or a backslash trick opens the app's root.
 */

const BASE = "https://teezos.invalid";
const ICON = "/icons/icon-192.png";

const record = (value: unknown): Record<string, unknown> | null =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function samePath(value: unknown): string {
	if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";
	// Browsers read "\" as "/" and drop tabs and newlines inside URLs: either can turn "/x" into "//host".
	if (/[\\\u0000-\u001f\u007f]/.test(value)) return "/";
	try {
		const url = new URL(value, BASE);
		return url.origin === BASE ? `${url.pathname}${url.search}${url.hash}` : "/";
	} catch {
		return "/";
	}
}

export function urlForClick(data: unknown): string {
	return samePath(record(data)?.["url"]);
}

export function notificationFor(payload: unknown): { title: string; options: NotificationOptions } | null {
	const fields = record(payload);
	const title = fields?.["title"];
	if (!fields || typeof title !== "string" || title.trim() === "") return null;
	const body = typeof fields["body"] === "string" ? fields["body"] : "";
	const tag = typeof fields["tag"] === "string" && fields["tag"] !== "" ? fields["tag"] : undefined;
	const options: NotificationOptions = { body, icon: ICON, badge: ICON, data: { url: samePath(fields["url"]) } };
	return { title, options: tag === undefined ? options : { ...options, tag } };
}

/** The app-icon badge a push asks for: a count of chats waiting on the user, or null when it says nothing. */
export function badgeFor(payload: unknown): number | null {
	const badge = record(payload)?.["badge"];
	return typeof badge === "number" && Number.isInteger(badge) && badge >= 0 && badge < 1000 ? badge : null;
}

/*
 * The app shell, kept so the app opens without the network (no tailnet, no
 * signal) and says it is offline instead of Safari's error page. Never the
 * API: every /api/ request (and every write, and other sites) goes to the
 * network untouched, so data is always live or visibly missing.
 *
 * - The page (a navigation): network first, so a deploy shows at once; the
 *   cached copy only when the network fails.
 * - /assets/*: file names carry a content hash, so a cached copy is never
 *   stale; cache first.
 * - Anything else of the app's (icons, manifest): network first, cache as
 *   the fallback.
 */

export const SHELL_CACHE = "teez-shell-v1";
export const SHELL_PAGE = "/index.html";

export type FetchPlan = "network" | "page" | "asset" | "static";

export function fetchPlan(method: string, url: URL, origin: string, mode: string): FetchPlan {
	if (method !== "GET" || url.origin !== origin) return "network";
	if (url.pathname === "/api" || url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return "network";
	if (mode === "navigate") return "page";
	if (url.pathname.startsWith("/assets/")) return "asset";
	return "static";
}

/** The hashed assets a built index.html loads: what the shell needs to start offline. */
export function assetsIn(html: string): string[] {
	const found = new Set<string>();
	for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) if (match[1]) found.add(match[1]);
	return [...found];
}

/** Cache names of older shells, to delete. */
export function staleCaches(names: readonly string[]): string[] {
	return names.filter((name) => name.startsWith("teez-shell-") && name !== SHELL_CACHE);
}
