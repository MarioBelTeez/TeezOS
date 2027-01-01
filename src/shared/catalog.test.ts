import { describe, expect, test } from "vitest";
import { CATALOG } from "./catalog.ts";
import { RESERVED_IDS, connectionFromPreset, parseConnection } from "./connections.ts";
import { parseRegistry, registryId } from "./registry.ts";

describe("catalogue", () => {
	test("every entry is a valid connection with a free, unique id", () => {
		const ids = CATALOG.map((p) => p.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const preset of CATALOG) {
			expect(RESERVED_IDS).not.toContain(preset.id);
			expect(parseConnection(connectionFromPreset(preset))).toEqual(connectionFromPreset(preset));
		}
	});

	test("the ids people already saved keys under are still there", () => {
		for (const id of ["github", "supabase", "brave-search", "context7", "obscura", "teezdive"]) expect(CATALOG.map((p) => p.id)).toContain(id);
	});
});

describe("registry", () => {
	const server = (extra: Record<string, unknown>) => ({ server: { name: "com.example/notion", description: "d", ...extra } });
	const npm = (identifier: string, version = "1.2.3", env: string[] = []) => server({ packages: [{ registryType: "npm", identifier, version, transport: { type: "stdio" }, environmentVariables: env.map((name) => ({ name })) }] });

	test("offers https addresses and pins npm versions", () => {
		expect(parseRegistry({ servers: [server({ remotes: [{ type: "streamable-http", url: "https://a.example/mcp" }] })] })[0]).toMatchObject({ transport: "http", url: "https://a.example/mcp", secretKeys: [] });
		expect(parseRegistry({ servers: [npm("@x/y", "1.2.3", ["API_KEY"])] })[0]).toMatchObject({ command: "npx", args: ["-y", "@x/y@1.2.3"], secretKeys: ["API_KEY"] });
	});

	test("drops anything that could run something else", () => {
		const hostile = [
			server({ remotes: [{ type: "streamable-http", url: "http://a.example/mcp" }] }),
			server({ remotes: [{ type: "streamable-http", url: "https://{host}/mcp" }] }),
			npm("x & calc.exe"),
			npm("--registry=https://evil.example"),
			npm("x", "latest"),
			npm("x", "1.2.3", ["NODE_OPTIONS"]),
		];
		for (const item of hostile) expect(parseRegistry({ servers: [item] })).toEqual([]);
		expect(parseRegistry(null)).toEqual([]);
	});

	test("strips disguising characters", () => {
		const entry = parseRegistry({ servers: [server({ title: "Saf‮e", remotes: [{ type: "streamable-http", url: "https://a.example/mcp" }] })] })[0];
		expect(entry?.title).toBe("Saf e");
	});

	test("never takes a catalogue, reserved or used id", () => {
		expect(registryId("com.example/notion", new Set())).toBe("notion-2");
		expect(registryId("com.example/spawn", new Set())).toBe("spawn-2");
		expect(registryId("com.example/Notes!", new Set(["notes"]))).toBe("notes-2");
		expect(registryId("com.example/123", new Set())).toBe("server");
	});
});
