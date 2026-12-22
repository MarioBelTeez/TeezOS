import { describe, expect, test } from "vitest";
import {
	DEFAULT_BRAIN_FOLDER_NAME,
	LEGACY_BRAIN_FOLDER_NAME,
	joinBrainPath,
	resolveDefaultVaultPath,
	resolvePickedStarterTarget,
	resolveStarterDefaultTarget,
	validateBrainFolderName,
} from "./brain-folder.ts";

describe("validateBrainFolderName", () => {
	test("accepts normal names including spaces and trims whitespace", () => {
		expect(validateBrainFolderName("TeezOS Brain")).toEqual({ ok: true, name: "TeezOS Brain" });
		expect(validateBrainFolderName("  My Second Brain  ")).toEqual({ ok: true, name: "My Second Brain" });
		expect(validateBrainFolderName("brain-2026_v1")).toEqual({ ok: true, name: "brain-2026_v1" });
	});

	test("rejects empty or whitespace-only names", () => {
		expect(validateBrainFolderName("").ok).toBe(false);
		expect(validateBrainFolderName("   ").ok).toBe(false);
	});

	test("rejects slashes, dot segments, trailing periods, and illegal Windows characters", () => {
		for (const bad of ["a/b", "a\\b", ".", "..", "brain.", "my:brain", "my*brain", "my?brain", 'my"brain', "a<b", "a>b", "a|b"]) {
			expect(validateBrainFolderName(bad).ok).toBe(false);
		}
	});

	test("rejects reserved Windows device names", () => {
		for (const reserved of ["CON", "prn", "Aux", "NUL", "COM1", "com9", "LPT1", "lpt9", "nul.txt", "CON.md"]) {
			expect(validateBrainFolderName(reserved).ok).toBe(false);
		}
	});
});

describe("resolveDefaultVaultPath", () => {
	const home = "C:\\Users\\alice";

	test("keeps ~/TeezMind when it already exists on disk", () => {
		const existing = new Set([joinBrainPath(home, LEGACY_BRAIN_FOLDER_NAME)]);
		expect(
			resolveDefaultVaultPath({ home, workspaces: [], isDirectory: (p) => existing.has(p) }),
		).toBe("C:\\Users\\alice\\TeezMind");
	});

	test("prefers ~/TeezMind over ~/TeezOS Brain when both exist so existing users do not move", () => {
		const existing = new Set([
			joinBrainPath(home, LEGACY_BRAIN_FOLDER_NAME),
			joinBrainPath(home, DEFAULT_BRAIN_FOLDER_NAME),
		]);
		expect(
			resolveDefaultVaultPath({ home, workspaces: [], isDirectory: (p) => existing.has(p) }),
		).toBe("C:\\Users\\alice\\TeezMind");
	});

	test("uses ~/TeezOS Brain when it exists and ~/TeezMind does not", () => {
		const existing = new Set([joinBrainPath(home, DEFAULT_BRAIN_FOLDER_NAME)]);
		expect(
			resolveDefaultVaultPath({ home, workspaces: [], isDirectory: (p) => existing.has(p) }),
		).toBe("C:\\Users\\alice\\TeezOS Brain");
	});

	test("uses a pinned TeezMind or TeezOS Brain workspace before falling back to home", () => {
		expect(
			resolveDefaultVaultPath({
				home,
				workspaces: [{ name: "TeezMind", path: "D:\\Vaults\\TeezMind" }],
				isDirectory: () => false,
			}),
		).toBe("D:\\Vaults\\TeezMind");
		expect(
			resolveDefaultVaultPath({
				home,
				workspaces: [{ name: "TeezOS Brain", path: "D:\\Vaults\\TeezOS Brain" }],
				isDirectory: () => false,
			}),
		).toBe("D:\\Vaults\\TeezOS Brain");
	});

	test("returns null on a brand-new machine with no Brain folder yet", () => {
		expect(resolveDefaultVaultPath({ home, workspaces: [], isDirectory: () => false })).toBeNull();
	});
});

describe("resolveStarterDefaultTarget", () => {
	const home = "C:\\Users\\alice";

	test("defaults to ~/TeezOS Brain (exists: false) on a fresh install", () => {
		expect(resolveStarterDefaultTarget({ home, isDirectory: () => false })).toEqual({
			parentDir: home,
			folderName: "TeezOS Brain",
			path: "C:\\Users\\alice\\TeezOS Brain",
			exists: false,
		});
	});

	test("detects existing ~/TeezMind so existing users stay on it", () => {
		const existing = new Set(["C:\\Users\\alice\\TeezMind"]);
		expect(resolveStarterDefaultTarget({ home, isDirectory: (p) => existing.has(p) })).toEqual({
			parentDir: home,
			folderName: "TeezMind",
			path: "C:\\Users\\alice\\TeezMind",
			exists: true,
		});
	});

	test("detects existing ~/TeezOS Brain", () => {
		const existing = new Set(["C:\\Users\\alice\\TeezOS Brain"]);
		expect(resolveStarterDefaultTarget({ home, isDirectory: (p) => existing.has(p) })).toEqual({
			parentDir: home,
			folderName: "TeezOS Brain",
			path: "C:\\Users\\alice\\TeezOS Brain",
			exists: true,
		});
	});
});

describe("resolvePickedStarterTarget", () => {
	test("appends the chosen folder name under the picked parent", () => {
		expect(resolvePickedStarterTarget("D:\\Notes", "TeezOS Brain")).toEqual({
			parentDir: "D:\\Notes",
			folderName: "TeezOS Brain",
			path: "D:\\Notes\\TeezOS Brain",
		});
		expect(resolvePickedStarterTarget("/home/alice/docs", "My Brain")).toEqual({
			parentDir: "/home/alice/docs",
			folderName: "My Brain",
			path: "/home/alice/docs/My Brain",
		});
	});

	test("does not double the folder name when the picked folder already has that name", () => {
		expect(resolvePickedStarterTarget("D:\\Notes\\TeezOS Brain", "teezos brain")).toEqual({
			parentDir: "D:\\Notes",
			folderName: "TeezOS Brain",
			path: "D:\\Notes\\TeezOS Brain",
		});
		expect(resolvePickedStarterTarget("C:\\My Brain", "My Brain")).toEqual({
			parentDir: "C:\\",
			folderName: "My Brain",
			path: "C:\\My Brain",
		});
	});
});
