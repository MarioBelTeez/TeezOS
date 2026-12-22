import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHANGELOG, compareVersions, whatsNewFor, type ChangelogEntry } from "./changelog.ts";

const version = (JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as { version: string }).version;

describe("CHANGELOG", () => {
	test("the version being built says what changed (add an entry before bumping package.json)", () => {
		expect(CHANGELOG.map((e) => e.version)).toContain(version);
	});

	test("newest first, no repeats, nothing empty", () => {
		const versions = CHANGELOG.map((e) => e.version);
		expect(new Set(versions).size).toBe(versions.length);
		for (let i = 1; i < versions.length; i++) expect(compareVersions(versions[i - 1]!, versions[i]!), versions[i]).toBe(1);
		for (const entry of CHANGELOG) {
			expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(entry.sections.length, entry.version).toBeGreaterThan(0);
			for (const section of entry.sections) expect(section.items.length, `${entry.version} ${section.title}`).toBeGreaterThan(0);
		}
	});
});

describe("compareVersions", () => {
	test("compares each part as a number", () => {
		expect(compareVersions("1.0.10", "1.0.9")).toBe(1);
		expect(compareVersions("1.0.9", "1.0.10")).toBe(-1);
		expect(compareVersions("1.1.0", "1.1.0")).toBe(0);
	});
});

describe("whatsNewFor", () => {
	const log: ChangelogEntry[] = ["1.0.15", "1.0.14", "1.0.13", "1.0.12"].map((v) => ({ version: v, date: "2026-12-22", sections: [{ title: "x", items: ["y"] }] }));
	const versions = (list: readonly ChangelogEntry[]): string[] => list.map((e) => e.version);

	test("after an update, every version since the last one seen", () => {
		expect(versions(whatsNewFor("1.0.15", "1.0.12", true, log))).toEqual(["1.0.15", "1.0.14", "1.0.13"]);
	});

	test("nothing when already seen, or after a downgrade", () => {
		expect(whatsNewFor("1.0.15", "1.0.15", true, log)).toEqual([]);
		expect(whatsNewFor("1.0.14", "1.0.15", true, log)).toEqual([]);
	});

	test("a fresh install shows nothing; someone who used TeezOS before this window sees the current notes once", () => {
		expect(whatsNewFor("1.0.15", null, false, log)).toEqual([]);
		expect(versions(whatsNewFor("1.0.15", null, true, log))).toEqual(["1.0.15"]);
	});
});
