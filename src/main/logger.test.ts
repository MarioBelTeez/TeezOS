import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createLogger, scrubSecrets } from "./logger.ts";

const tempDirs: string[] = [];
afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("scrubSecrets", () => {
	test("redacts GitHub, API, Bearer, and URL credentials", () => {
		const input = [
			"ghp_" + "a".repeat(36),
			"github_pat_" + "B1_".repeat(15),
			"sk-ant-" + "x".repeat(32),
			"gsk_" + "y".repeat(24),
			"Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
			"https://alice:supersecret@example.com/repo.git",
		].join(" | ");
		const out = scrubSecrets(input);
		expect(out).not.toContain("a".repeat(20));
		expect(out).not.toContain("B1_".repeat(10));
		expect(out).not.toContain("x".repeat(20));
		expect(out).not.toContain("y".repeat(20));
		expect(out).not.toContain("eyJhbGciOiJIUzI1NiJ9");
		expect(out).not.toContain("supersecret");
		expect(out).toContain("https://alice:[REDACTED]@example.com/repo.git");
	});
});

describe("createLogger", () => {
	test("writes scrubbed lines and rotates when maxBytes is exceeded", () => {
		const dir = mkdtempSync(path.join(os.tmpdir(), "teez-log-test-"));
		tempDirs.push(dir);
		const logger = createLogger(dir, { maxBytes: 120, now: () => new Date("2026-12-22T12:00:00.000Z") });

		logger.info("started with token ghp_" + "z".repeat(36));
		logger.warn("a".repeat(140));
		logger.error("after rotation", new Error("boom"));

		expect(existsSync(path.join(dir, "main.log.1"))).toBe(true);
		const rotated = readFileSync(path.join(dir, "main.log.1"), "utf8");
		const current = readFileSync(path.join(dir, "main.log"), "utf8");
		expect(rotated).toContain("[REDACTED]");
		expect(rotated).not.toContain("z".repeat(20));
		expect(current).toContain("[ERROR] after rotation");
		expect(current).toContain("boom");
	});
});
