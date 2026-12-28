import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { ConnectionManager } from "./manager.ts";
import { TOKENS } from "./oauth.ts";

test("removing a connection during its sign-in keeps no token", async () => {
	const stored = new Map<string, Record<string, string>>();
	const secrets = { get: (id: string) => stored.get(id) ?? {}, set: (id: string, v: Readonly<Record<string, string>>) => void stored.set(id, { ...v }), remove: (id: string) => void stored.delete(id) };
	const manager = new ConnectionManager(path.join(mkdtempSync(path.join(tmpdir(), "signin-")), "c.json"), secrets);
	manager.save({ id: "notion", name: "Notion", preset: "notion", transport: "http", url: "https://mcp.notion.com/mcp", secretKeys: [], enabled: false });
	const answer = await manager.signIn("notion", () => undefined, async (id) => {
		manager.remove(id);
		secrets.set(id, { [TOKENS]: "{}" });
	});
	expect(answer.failed).toBe(true);
	expect(manager.signedIn("notion")).toBe(false);
});
