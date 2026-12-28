import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { ConnectionManager, type SecretsAccess } from "./manager.ts";
import { SignInNeeded, authProvider, listenForCode } from "./oauth.ts";

function memory(): SecretsAccess {
	const all = new Map<string, Record<string, string>>();
	return { get: (id) => ({ ...all.get(id) }), set: (id, values) => void all.set(id, { ...values }), remove: (id) => void all.delete(id) };
}

const notion = { id: "notion", name: "Notion", preset: "notion", transport: "http", url: "https://mcp.notion.com/mcp", secretKeys: [], enabled: true };

describe("browser sign-in", () => {
	test("a wrong state is refused and the right one gives the code", async () => {
		const callback = await listenForCode("right");
		try {
			expect((await fetch(`${callback.redirect}?state=wrong&code=stolen`)).status).toBe(400);
			expect((await fetch(`${callback.redirect}?state=right&code=good`)).status).toBe(200);
			expect(await callback.code).toBe("good");
		} finally {
			callback.close();
		}
	});

	test("gives up after the time limit", async () => {
		const callback = await listenForCode("s", 20);
		await expect(callback.code).rejects.toThrow(/timed out/);
		callback.close();
	});

	test("without a way to open a browser, asking to sign in fails", () => {
		const provider = authProvider("notion", memory(), "http://127.0.0.1/callback");
		expect(() => provider.redirectToAuthorization(new URL("https://a.example"))).toThrow(SignInNeeded);
	});

	test("tokens are not shown as keys, and do not follow a changed address", () => {
		const secrets = memory();
		const manager = new ConnectionManager(join(mkdtempSync(join(tmpdir(), "oauth-")), "c.json"), secrets);
		manager.save(notion);
		void authProvider("notion", secrets, "http://127.0.0.1/callback").saveTokens({ access_token: "secret", token_type: "Bearer" });
		manager.save({ ...notion, enabled: false });
		expect(manager.signedIn("notion")).toBe(true);
		expect(manager.keysSet("notion")).toEqual([]);
		manager.save({ ...notion, url: "https://elsewhere.example/mcp" });
		expect(manager.signedIn("notion")).toBe(false);
	});
});
