import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConnectionManager, type SecretsAccess } from "./manager.ts";

function memorySecrets(): SecretsAccess & { readonly data: Map<string, Record<string, string>> } {
	const data = new Map<string, Record<string, string>>();
	return {
		data,
		get: (id) => data.get(id) ?? {},
		set: (id, values) => void data.set(id, { ...values }),
		remove: (id) => void data.delete(id),
	};
}

let dir: string;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "teezos-conn-"));
});
afterAll(async () => {
	await rm(dir, { recursive: true, force: true });
});

const echo = (enabled = true) => ({
	id: "echo",
	name: "Echo",
	preset: "custom",
	transport: "stdio",
	command: process.execPath,
	args: [join(__dirname, "__fixtures__", "echo-server.mjs")],
	secretKeys: ["ECHO_KEY"],
	enabled,
});

describe("ConnectionManager with a real stdio MCP server", () => {
	it("saves, keeps keys out of the file, and runs tools", async () => {
		const secrets = memorySecrets();
		const file = join(dir, "connections.json");
		const manager = new ConnectionManager(file, secrets);
		expect(manager.save(echo(), { ECHO_KEY: " k-123 " })).toMatchObject({ id: "echo" });
		expect(await readFile(file, "utf8")).not.toContain("k-123");
		expect(manager.keysSet("echo")).toEqual(["ECHO_KEY"]);

		expect(manager.toolsList().text).toContain("- echo: Echo.");
		const list = await manager.run("echo", []);
		expect(list.text).toContain("echo: 3 tools");
		expect(list.text).toContain("- echo: Says the text back.");
		expect(list.text).not.toContain("Second line");

		const help = await manager.run("echo", ["echo", "--help"]);
		expect(help.text).toContain("- text (string, required): What to say");
		expect(help.text).toContain("- times (number):");

		expect(await manager.run("echo", ["echo", "text=hi", "times=3"])).toEqual({ text: "hi hi hi", failed: false });
		expect(await manager.run("echo", ["echo", "--json", '{"text":"json"}'])).toEqual({ text: "json", failed: false });
		// Its own key, and nothing of the app's environment beyond the basics.
		process.env["TEEZOS_TOKEN"] = "secret-of-the-app";
		expect((await manager.run("echo", ["whoami"])).text).toBe("key=k-123 other=none");
		expect(await manager.run("echo", ["fail"])).toEqual({ text: "nope", failed: true });
		expect((await manager.run("echo", ["nope"])).text).toContain("has no tool nope");
		expect((await manager.run("echo", ["echo", "oops"])).text).toContain("is not key=value");
		expect((await manager.test("echo")).text).toContain("Connected: 3 tools");
		await manager.closeAll();
	}, 60_000);

	it("keeps a key left out, clears one given as empty, and forgets on remove", () => {
		const secrets = memorySecrets();
		const manager = new ConnectionManager(join(dir, "c2.json"), secrets);
		manager.save(echo(), { ECHO_KEY: "a" });
		manager.save(echo(false), {});
		expect(secrets.get("echo")).toEqual({ ECHO_KEY: "a" });
		expect(manager.enabled()).toEqual([]);
		manager.save(echo(), { ECHO_KEY: "" });
		expect(secrets.get("echo")).toEqual({});
		manager.remove("echo");
		expect(manager.list()).toEqual([]);
		expect(secrets.data.has("echo")).toBe(false);
	});

	it("refuses a bad connection and an off one", async () => {
		const manager = new ConnectionManager(join(dir, "c3.json"), memorySecrets());
		expect(manager.save({ ...echo(), id: "spawn" })).toHaveProperty("error");
		expect(manager.save({ ...echo(), transport: "http", url: "http://example.com/mcp" })).toHaveProperty("error");
		manager.save(echo(false));
		expect((await manager.run("echo", [])).text).toContain("No connection echo is on");
	});

	it("explains a program that does not exist", async () => {
		const manager = new ConnectionManager(join(dir, "c4.json"), memorySecrets());
		manager.save({ ...echo(), command: "teezos-no-such-program-xyz", args: [] });
		const result = await manager.test("echo");
		expect(result.failed).toBe(true);
	}, 60_000);

	it("moves a damaged connections.json aside as .corrupt instead of silently discarding it", () => {
		const file = join(dir, "broken.json");
		writeFileSync(file, "{ not valid json", "utf8");
		const manager = new ConnectionManager(file, memorySecrets());
		expect(manager.list()).toEqual([]);
		expect(existsSync(file)).toBe(false);
		expect(readFileSync(`${file}.corrupt`, "utf8")).toBe("{ not valid json");
	});
});
