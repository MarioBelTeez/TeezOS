import { assetsIn, badgeFor, fetchPlan, notificationFor, SHELL_CACHE, SHELL_PAGE, staleCaches, urlForClick } from "./sw-logic.ts";

/**
 * The service worker, built to /sw.js (same origin, as the CSP and the push
 * spec require). It shows pushes (and sets the app-icon badge they carry),
 * handles taps on them, and keeps the app shell so the app opens offline.
 * The API is never cached (see sw-logic.ts).
 *
 * The project's lib is DOM, not WebWorker (the two clash), so the few
 * service-worker types used here are spelled out.
 */

type Extendable = Event & { waitUntil(task: Promise<unknown>): void };
type PushEvent = Extendable & { readonly data: { json(): unknown } | null };
type ClickEvent = Extendable & { readonly notification: Notification };
type FetchEvent = Extendable & { readonly request: Request; respondWith(response: Promise<Response>): void };
type WindowClient = { readonly url: string; focus(): Promise<unknown>; postMessage(message: unknown): void };
type BadgeNavigator = { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
type Scope = {
	readonly registration: ServiceWorkerRegistration;
	readonly location: Location;
	readonly navigator: BadgeNavigator;
	readonly clients: {
		matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<readonly WindowClient[]>;
		openWindow(url: string): Promise<unknown>;
	};
	addEventListener(type: "push", listener: (event: PushEvent) => void): void;
	addEventListener(type: "notificationclick", listener: (event: ClickEvent) => void): void;
	addEventListener(type: "install" | "activate", listener: (event: Extendable) => void): void;
	addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void;
};

const scope = self as unknown as Scope;

function payloadOf(event: PushEvent): unknown {
	try {
		return event.data?.json() ?? null;
	} catch {
		return null;
	}
}

/** The badge a push asks for; a browser without badges (or one that refuses) is left alone. */
async function setBadge(count: number | null): Promise<void> {
	if (count === null) return;
	try {
		if (count === 0) await scope.navigator.clearAppBadge?.();
		else await scope.navigator.setAppBadge?.(count);
	} catch {
		// No badge: the notification still shows.
	}
}

scope.addEventListener("push", (event) => {
	const payload = payloadOf(event);
	// iOS revokes push for a worker that receives one and shows nothing, so a bad payload still notifies.
	const shown = notificationFor(payload) ?? { title: "TeezOS", options: { body: "Something needs a look.", data: { url: "/" } } };
	event.waitUntil(Promise.all([scope.registration.showNotification(shown.title, shown.options), setBadge(badgeFor(payload))]));
});

scope.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const url = urlForClick(event.notification.data);
	event.waitUntil(
		scope.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
			const open = windows[0];
			if (!open) return scope.clients.openWindow(url);
			open.postMessage({ type: "open", url });
			return open.focus();
		}),
	);
});

/** Keeps this page and drops cached assets it no longer loads (an old deploy's). */
async function keepPage(page: Response): Promise<void> {
	const cache = await caches.open(SHELL_CACHE);
	const html = await page.clone().text();
	await cache.put(SHELL_PAGE, page);
	const wanted = new Set(assetsIn(html));
	for (const request of await cache.keys()) {
		const path = new URL(request.url).pathname;
		if (path.startsWith("/assets/") && !wanted.has(path)) await cache.delete(request);
	}
}

/** The shell, fetched once at install: never fails the install (push must keep working). */
async function precache(): Promise<void> {
	try {
		const page = await fetch(SHELL_PAGE, { cache: "no-store" });
		if (!page.ok) return;
		const cache = await caches.open(SHELL_CACHE);
		const html = await page.clone().text();
		await cache.put(SHELL_PAGE, page);
		await Promise.all(
			assetsIn(html).map(async (asset) => {
				const res = await fetch(asset);
				if (res.ok) await cache.put(asset, res);
			}),
		);
	} catch {
		// Offline at install: the shell is cached on the next visit instead.
	}
}

scope.addEventListener("install", (event) => event.waitUntil(precache()));

scope.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((names) => Promise.all(staleCaches(names).map((name) => caches.delete(name))))
			.catch(() => undefined),
	);
});

const OFFLINE_PAGE = "<!doctype html><meta name=viewport content='width=device-width'><title>TeezOS</title><body style='background:#0a0708;color:#eee;font:17px system-ui;padding:2em'>TeezOS is offline. Reconnect to the tailnet and reopen the app.";

scope.addEventListener("fetch", (event) => {
	const { request } = event;
	const plan = fetchPlan(request.method, new URL(request.url), scope.location.origin, request.mode);
	if (plan === "network") return;

	if (plan === "page") {
		event.respondWith(
			fetch(request).then(
				(response) => {
					if (response.ok) event.waitUntil(keepPage(response.clone()).catch(() => undefined));
					return response;
				},
				async () => (await caches.match(SHELL_PAGE)) ?? new Response(OFFLINE_PAGE, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } }),
			),
		);
		return;
	}

	if (plan === "asset") {
		event.respondWith(
			caches.match(request).then(
				(cached) =>
					cached ??
					fetch(request).then((response) => {
						if (response.ok) {
							const copy = response.clone();
							event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined));
						}
						return response;
					}),
			),
		);
		return;
	}

	event.respondWith(
		fetch(request).then(
			(response) => {
				if (response.ok) {
					const copy = response.clone();
					event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined));
				}
				return response;
			},
			async () => (await caches.match(request)) ?? Response.error(),
		),
	);
});
