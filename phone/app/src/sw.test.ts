import { describe, expect, test } from "vitest";
import { assetsIn, badgeFor, fetchPlan, notificationFor, SHELL_CACHE, staleCaches, urlForClick } from "./sw-logic.ts";

describe("urlForClick", () => {
	test("opens only same-origin paths from a notification", () => {
		expect(urlForClick({ url: "/chat/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" })).toBe("/chat/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed");
		expect(urlForClick({ url: "/runs/r-12?x=1#end" })).toBe("/runs/r-12?x=1#end");
		expect(urlForClick({ url: "https://evil.example/phish" })).toBe("/");
		expect(urlForClick({ url: "//evil.example/phish" })).toBe("/");
		expect(urlForClick({ url: "/\\evil.example" })).toBe("/");
		expect(urlForClick({ url: "javascript:alert(1)" })).toBe("/");
		expect(urlForClick({ url: "server" })).toBe("/");
		expect(urlForClick({ url: "/\t/evil.example" })).toBe("/");
		expect(urlForClick({ url: 42 })).toBe("/");
		expect(urlForClick(null)).toBe("/");
		expect(urlForClick("/server")).toBe("/");
	});
});

describe("notificationFor", () => {
	test("turns the server's payload into a notification that remembers where to go", () => {
		const shown = notificationFor({ title: "Backup failed", body: "vzdump 101 ended with an error", url: "/server", tag: "server-backup" });
		expect(shown).not.toBeNull();
		expect(shown?.title).toBe("Backup failed");
		expect(shown?.options.body).toBe("vzdump 101 ended with an error");
		expect(shown?.options.tag).toBe("server-backup");
		expect(shown?.options.data).toEqual({ url: "/server" });
	});

	test("refuses a payload without a title", () => {
		expect(notificationFor(null)).toBeNull();
		expect(notificationFor("hello")).toBeNull();
		expect(notificationFor({ body: "no title" })).toBeNull();
		expect(notificationFor({ title: "" })).toBeNull();
	});

	test("never carries a foreign url into the click", () => {
		const shown = notificationFor({ title: "Hi", body: "", url: "https://evil.example", tag: "x" });
		expect(shown?.options.data).toEqual({ url: "/" });
	});
});

describe("badgeFor", () => {
	test("takes a sane count from a push, and nothing else", () => {
		expect(badgeFor({ title: "x", badge: 2 })).toBe(2);
		expect(badgeFor({ title: "x", badge: 0 })).toBe(0);
		expect(badgeFor({ title: "x" })).toBeNull();
		expect(badgeFor({ badge: -1 })).toBeNull();
		expect(badgeFor({ badge: 1.5 })).toBeNull();
		expect(badgeFor({ badge: "3" })).toBeNull();
		expect(badgeFor(null)).toBeNull();
	});
});

describe("fetchPlan", () => {
	const origin = "https://teez-phone.example";
	const plan = (path: string, mode = "cors", method = "GET", base = origin) => fetchPlan(method, new URL(path, base), origin, mode);

	test("never touches the API, writes, other sites or the worker itself", () => {
		expect(plan("/api/mirror")).toBe("network");
		expect(plan("/api/mirror/chats/a/events")).toBe("network");
		expect(plan("/api")).toBe("network");
		expect(plan("/api/push/subscribe", "cors", "POST")).toBe("network");
		expect(plan("/pc", "navigate", "POST")).toBe("network");
		expect(plan("/assets/index-abc.js", "cors", "GET", "https://cdn.example")).toBe("network");
		expect(plan("/sw.js")).toBe("network");
	});

	test("pages network first, hashed assets cache first, the rest network first", () => {
		expect(plan("/pc/chat-1", "navigate")).toBe("page");
		expect(plan("/", "navigate")).toBe("page");
		expect(plan("/assets/index-abc123.js")).toBe("asset");
		expect(plan("/icons/icon-192.png")).toBe("static");
		expect(plan("/manifest.webmanifest")).toBe("static");
	});
});

describe("assetsIn", () => {
	test("finds the hashed files a built index.html loads", () => {
		const html = `<script type="module" crossorigin src="/assets/index-AbC_12.js"></script><link rel="stylesheet" href="/assets/index-9f.css"><link rel="icon" href="/icons/icon.png"><script src="/assets/index-AbC_12.js"></script>`;
		expect(assetsIn(html)).toEqual(["/assets/index-AbC_12.js", "/assets/index-9f.css"]);
	});
});

describe("staleCaches", () => {
	test("drops older shells only", () => {
		expect(staleCaches(["teez-shell-v0", SHELL_CACHE, "something-else"])).toEqual(["teez-shell-v0"]);
	});
});

