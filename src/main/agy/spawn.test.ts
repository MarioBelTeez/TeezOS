import { describe, expect, test } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSpawn } from "./session.ts";

/**
 * defaultSpawn runs agy chat turns and Codex app-server through a hidden
 * cmd.exe on Windows. This starts a real process through it to check what the
 * agents rely on still works: the arguments arrive exactly, stdin reaches the
 * process, stdout comes back, and the exit code passes through cmd.
 */
describe.runIf(process.platform === "win32")("defaultSpawn through cmd.exe (Windows)", () => {
	test("arguments, stdin, stdout and the exit code survive the cmd.exe wrapper", async () => {
		const dir = mkdtempSync(join(tmpdir(), "teez-spawn-"));
		try {
			const script = join(dir, "echo.mjs");
			writeFileSync(
				script,
				`let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
	process.stdout.write(JSON.stringify({ args: process.argv.slice(2), input }));
	process.exit(3);
});`,
			);
			const args = [script, "--add-dir", "C:\\Users\\Some One\\project", "--model", "gemini-3.8-flash-high", "-p="];
			const child = defaultSpawn(process.execPath, args, { cwd: dir });
			let out = "";
			child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
			const code = await new Promise<number | null>((resolve) => {
				child.on("close", resolve);
				child.stdin.end(`{"event":"user","message":{"content":"a & b | \\"c\\" %PATH% ^"}}\n`);
			});
			expect(code).toBe(3);
			expect(JSON.parse(out)).toEqual({
				args: args.slice(1),
				input: `{"event":"user","message":{"content":"a & b | \\"c\\" %PATH% ^"}}\n`,
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 20_000);
});
