import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const { makeHelpersExecutable, missingPtyFiles, ptyFiles } = createRequire(import.meta.url)("./pty-files.cjs") as {
	ptyFiles: (platform: string, arch: string) => string[];
	missingPtyFiles: (dir: string, platform: string, arch: string, exists?: (file: string) => boolean) => string[];
	makeHelpersExecutable: (dir: string) => number;
};
const installed = join(import.meta.dirname, "..", "node_modules", "node-pty");

test("the installed node-pty has what this system needs", () => {
	expect(missingPtyFiles(installed, process.platform, process.arch)).toEqual([]);
});

test("its package has the ready builds for Windows and both Macs", () => {
	for (const [platform, arch] of [["win32", "x64"], ["darwin", "x64"], ["darwin", "arm64"]] as const) {
		expect(missingPtyFiles(installed, platform, arch), `${platform}-${arch}`).toEqual([]);
	}
});

test("says what is missing", () => {
	expect(missingPtyFiles("/x", "linux", "x64", () => false)).toEqual(["build/Release/pty.node"]);
	expect(missingPtyFiles("/x", "darwin", "arm64", (file) => file.endsWith("pty.node"))).toEqual(["prebuilds/darwin-arm64/spawn-helper"]);
	expect(ptyFiles("darwin", "x64")).toHaveLength(2);
});

test("makes the helpers executable", () => {
	const dir = mkdtempSync(join(tmpdir(), "teezos-pty-"));
	try {
		expect(makeHelpersExecutable(dir)).toBe(0);
		const helper = join(dir, "prebuilds", "darwin-arm64", "spawn-helper");
		mkdirSync(join(helper, ".."), { recursive: true });
		mkdirSync(join(dir, "prebuilds", "win32-x64"));
		writeFileSync(helper, "", { mode: 0o644 });
		expect(makeHelpersExecutable(dir)).toBe(1);
		// Windows has no such bit.
		if (process.platform !== "win32") expect(statSync(helper).mode & 0o111).toBe(0o111);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
