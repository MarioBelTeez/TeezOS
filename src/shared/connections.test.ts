import { describe, expect, it } from "vitest";
import { PRESETS, connectionFromPreset, formatToolResult, isServiceUrl, parseConnection, parseToolArgs } from "./connections.ts";

describe("connections", () => {
	it("every preset makes a valid connection", () => {
		for (const preset of PRESETS) expect(parseConnection(connectionFromPreset(preset))).toEqual(connectionFromPreset(preset));
	});

	it("refuses bad ids, reserved names, plain http and unknown transports", () => {
		const ok = { id: "my-db", name: "DB", transport: "stdio", command: "npx", args: ["x"], secretKeys: ["API_KEY", "lower"] };
		expect(parseConnection(ok)).toMatchObject({ id: "my-db", secretKeys: ["API_KEY"], enabled: true });
		expect(parseConnection({ ...ok, id: "My DB" })).toBeNull();
		expect(parseConnection({ ...ok, id: "spawn" })).toBeNull();
		expect(parseConnection({ ...ok, transport: "ws" })).toBeNull();
		expect(parseConnection({ ...ok, command: " " })).toBeNull();
		expect(isServiceUrl("https://x.dev/mcp")).toBe(true);
		expect(isServiceUrl("http://127.0.0.1:3000/mcp")).toBe(true);
		expect(isServiceUrl("http://x.dev/mcp")).toBe(false);
		expect(isServiceUrl("file:///c:/x")).toBe(false);
		expect(parseConnection({ ...ok, transport: "http", url: "https://x.dev", bearerKey: "NOT_LISTED" })).not.toHaveProperty("bearerKey");
	});

	it("reads key=value with JSON values, or one --json object", () => {
		expect(parseToolArgs(["q=react", "limit=5", "deep=true", "tags=[1,2]", "text=hello world"])).toEqual({ ok: true, args: { q: "react", limit: 5, deep: true, tags: [1, 2], text: "hello world" } });
		expect(parseToolArgs(["--json", '{"a":1}'])).toEqual({ ok: true, args: { a: 1 } });
		expect(parseToolArgs(["--json", "[1]"])).toMatchObject({ ok: false });
		expect(parseToolArgs(["oops"])).toMatchObject({ ok: false });
		expect(parseToolArgs(["id=007x"])).toEqual({ ok: true, args: { id: "007x" } });
	});

	it("turns a result into text and flags errors", () => {
		expect(formatToolResult({ content: [{ type: "text", text: "a" }, { type: "image", data: "…" }] })).toEqual({ text: "a\n[image omitted]", failed: false });
		expect(formatToolResult({ content: [], structuredContent: { n: 1 }, isError: true })).toMatchObject({ failed: true });
		expect(formatToolResult({}).text).toBe("(no output)");
	});
});
