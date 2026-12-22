import { afterEach, describe, expect, it, test, vi } from "vitest";
import { keyBytes, resyncPush, sendTestPush, withTimeout } from "./push.ts";

describe("keyBytes", () => {
	test("reads a URL-safe base64 VAPID key without padding", () => {
		// 0xfb 0xff 0xfe is "+//+" in plain base64 and "-__-" URL-safe.
		expect([...keyBytes("-__-")]).toEqual([0xfb, 0xff, 0xfe]);
		expect([...keyBytes("AQI")]).toEqual([1, 2]);
	});
});

describe("withTimeout", () => {
	test("passes a result through in time and fails with the message when it is late", async () => {
		await expect(withTimeout(Promise.resolve(7), 50, "late")).resolves.toBe(7);
		await expect(withTimeout(new Promise(() => undefined), 10, "The service worker is not ready.")).rejects.toThrow("The service worker is not ready.");
	});
});

/** A browser with push, as far as push.ts looks at one. */
function browser(opts: { permission: NotificationPermission; subscription: { endpoint: string } | null }) {
	const subscription = opts.subscription ? { ...opts.subscription, toJSON: () => ({ endpoint: opts.subscription!.endpoint, keys: { p256dh: "p", auth: "a" } }) } : null;
	const made = { endpoint: "https://push.example/new", toJSON: () => ({ endpoint: "https://push.example/new", keys: { p256dh: "p", auth: "a" } }) };
	const pushManager = { getSubscription: vi.fn(async () => subscription), subscribe: vi.fn(async () => made) };
	const registration = { pushManager };
	const calls: { url: string; body: unknown }[] = [];
	vi.stubGlobal("Notification", { permission: opts.permission });
	vi.stubGlobal("window", { PushManager: class {}, Notification: {} });
	vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(registration), getRegistration: async () => registration } });
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
			if (url === "/api/push/key") return new Response(JSON.stringify({ publicKey: "AQAB" }));
			return new Response(JSON.stringify({ ok: true, sent: 1 }));
		}),
	);
	return { pushManager, calls };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("resyncPush", () => {
	it("hands the existing subscription to the server again on launch", async () => {
		const { calls, pushManager } = browser({ permission: "granted", subscription: { endpoint: "https://push.example/me" } });
		expect(await resyncPush()).toMatchObject({ ok: true });
		expect(calls).toEqual([{ url: "/api/push/subscribe", body: { endpoint: "https://push.example/me", keys: { p256dh: "p", auth: "a" } } }]);
		expect(pushManager.subscribe).not.toHaveBeenCalled();
	});

	it("subscribes again when permission is given but the subscription is gone", async () => {
		const { calls, pushManager } = browser({ permission: "granted", subscription: null });
		expect(await resyncPush()).toMatchObject({ ok: true });
		expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: keyBytes("AQAB") });
		expect(calls.map((c) => c.url)).toEqual(["/api/push/key", "/api/push/subscribe"]);
	});

	it("never asks for permission on its own", async () => {
		const { calls } = browser({ permission: "default", subscription: null });
		expect(await resyncPush()).toBeNull();
		expect(calls).toEqual([]);
	});
});

describe("sendTestPush", () => {
	it("resyncs, then asks the server for a test push naming this phone", async () => {
		const { calls } = browser({ permission: "granted", subscription: { endpoint: "https://push.example/me" } });
		expect(await sendTestPush()).toMatchObject({ ok: true });
		expect(calls.map((c) => c.url)).toEqual(["/api/push/subscribe", "/api/push/test"]);
		expect(calls[1]?.body).toEqual({ endpoint: "https://push.example/me" });
	});

	it("says notifications are off rather than sending nothing", async () => {
		browser({ permission: "denied", subscription: null });
		expect(await sendTestPush()).toMatchObject({ ok: false, error: "Notifications are not on for this phone yet." });
	});
});
