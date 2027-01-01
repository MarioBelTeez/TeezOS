import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { TOOLS, findTool, installTool, type ToolHost } from "./tools.ts";

const host = (): ToolHost => ({ root: mkdtempSync(path.join(tmpdir(), "tools-")), env: {}, platform: "win32", arch: "x64" });

describe("tools", () => {
	test("finds nothing until the program is there", () => {
		const h = host();
		expect(findTool("obscura", h)).toBeNull();
		mkdirSync(path.join(h.root, "obscura"));
		writeFileSync(path.join(h.root, "obscura", "obscura.exe"), "");
		expect(findTool("obscura", h)).toBe(path.join(h.root, "obscura", "obscura.exe"));
	});

	test("a download with the wrong checksum is never unpacked", async () => {
		const h = host();
		let unpacked = false;
		const deps = { download: async () => Buffer.from("tampered"), unzip: async () => void (unpacked = true) };
		await expect(installTool("obscura", h, deps)).rejects.toThrow(/does not match/);
		expect(unpacked).toBe(false);
		expect(existsSync(path.join(h.root, "obscura"))).toBe(false);
	});

	test("the pinned release is one https download with a full checksum", () => {
		expect(TOOLS["obscura"]!.url).toMatch(/^https:\/\/github\.com\/h4ckf0r0day\/obscura\/releases\/download\/v[\d.]+\//);
		expect(TOOLS["obscura"]!.sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	test("is not offered off Windows", async () => {
		await expect(installTool("obscura", { ...host(), platform: "linux" })).rejects.toThrow(/can't install/);
	});

	test("auto-detects a local TeezDive MCP bundle from USERPROFILE/Projects/teezdive", () => {
		const h = host();
		const fakeHome = mkdtempSync(path.join(tmpdir(), "teezdive-home-"));
		const bundle = path.join(fakeHome, "Projects", "teezdive", "out", "mcp", "server.js");
		mkdirSync(path.dirname(bundle), { recursive: true });
		writeFileSync(bundle, "// bundle\n");
		expect(findTool("teezdive", { ...h, env: { USERPROFILE: fakeHome } })).toBe(bundle);
	});
});
