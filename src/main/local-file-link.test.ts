import path from "node:path";
import { describe, expect, test } from "vitest";
import { decideLocalFileAction, resolveRelativeHref } from "./local-file-link.ts";

const winDeps = (map: Record<string, string>, dirs: ReadonlySet<string> = new Set()) => ({
	pathApi: path.win32,
	realpath: (target: string) => {
		const norm = path.win32.normalize(target);
		const hit = Object.entries(map).find(([k]) => path.win32.normalize(k).toLowerCase() === norm.toLowerCase());
		if (!hit) throw new Error(`ENOENT: ${target}`);
		return hit[1];
	},
	isDirectory: (target: string) => dirs.has(path.win32.normalize(target).toLowerCase()),
});

describe("decideLocalFileAction", () => {
	const roots = ["C:\\Users\\alice\\Projects\\demo", "C:\\Users\\alice\\Documents\\TeezMind"];

	test.each([
		"C:\\Users\\alice\\Projects\\demo\\README.md",
		"C:\\Users\\alice\\Projects\\demo\\notes.txt",
		"C:\\Users\\alice\\Projects\\demo\\report.pdf",
		"C:\\Users\\alice\\Projects\\demo\\assets\\logo.png",
		"C:\\Users\\alice\\Projects\\demo\\assets\\photo.JPG",
		"C:\\Users\\alice\\Projects\\demo\\assets\\anim.gif",
		"C:\\Users\\alice\\Projects\\demo\\assets\\hero.webp",
		"C:\\Users\\alice\\Projects\\demo\\assets\\icon.svg",
		"C:\\Users\\alice\\Projects\\demo\\data.csv",
		"C:\\Users\\alice\\Projects\\demo\\package.json",
		"C:\\Users\\alice\\Documents\\TeezMind\\brain\\debug.log",
	])("opens safe document %s inside an allowed root", (file) => {
		const deps = winDeps({
			[roots[0]!]: roots[0]!,
			[roots[1]!]: roots[1]!,
			[file]: file,
		});
		expect(decideLocalFileAction(file, roots, {}, deps)).toEqual({ action: "open", path: file });
	});

	test.each([
		"C:\\Users\\alice\\Projects\\demo\\run.exe",
		"C:\\Users\\alice\\Projects\\demo\\setup.bat",
		"C:\\Users\\alice\\Projects\\demo\\build.cmd",
		"C:\\Users\\alice\\Projects\\demo\\script.ps1",
		"C:\\Users\\alice\\Projects\\demo\\shortcut.lnk",
		"C:\\Users\\alice\\Projects\\demo\\site.url",
		"C:\\Users\\alice\\Projects\\demo\\screen.scr",
		"C:\\Users\\alice\\Projects\\demo\\index.js",
		"C:\\Users\\alice\\Projects\\demo\\macro.vbs",
		"C:\\Users\\alice\\Projects\\demo\\installer.msi",
		"C:\\Users\\alice\\Projects\\demo\\page.html",
		"C:\\Users\\alice\\Projects\\demo\\keys.reg",
		"C:\\Users\\alice\\Projects\\demo\\noext",
	])("reveals (never executes) %s inside an allowed root", (file) => {
		const deps = winDeps({
			[roots[0]!]: roots[0]!,
			[file]: file,
		});
		expect(decideLocalFileAction(file, roots, {}, deps)).toEqual({ action: "reveal", path: file });
	});

	test("reveals a safe document when reveal=true (Shift+click)", () => {
		const file = "C:\\Users\\alice\\Projects\\demo\\README.md";
		const deps = winDeps({ [roots[0]!]: roots[0]!, [file]: file });
		expect(decideLocalFileAction(file, roots, { reveal: true }, deps)).toEqual({ action: "reveal", path: file });
	});

	test("reveals a directory inside an allowed root", () => {
		const folder = "C:\\Users\\alice\\Projects\\demo\\docs";
		const deps = winDeps({ [roots[0]!]: roots[0]!, [folder]: folder }, new Set([folder.toLowerCase()]));
		expect(decideLocalFileAction(folder, roots, {}, deps)).toEqual({ action: "reveal", path: folder });
	});

	test("denies files outside every pinned workspace and vault", () => {
		const outside = "C:\\Windows\\System32\\calc.exe";
		const outsideDoc = "C:\\Users\\alice\\Downloads\\notes.md";
		const deps = winDeps({
			[roots[0]!]: roots[0]!,
			[roots[1]!]: roots[1]!,
			[outside]: outside,
			[outsideDoc]: outsideDoc,
		});
		expect(decideLocalFileAction(outside, roots, {}, deps).action).toBe("deny");
		expect(decideLocalFileAction(outsideDoc, roots, {}, deps).action).toBe("deny");
	});

	test("denies symlinks inside a workspace that resolve outside it", () => {
		const link = "C:\\Users\\alice\\Projects\\demo\\sneaky.md";
		const target = "C:\\Users\\alice\\.ssh\\id_ed25519";
		const deps = winDeps({ [roots[0]!]: roots[0]!, [link]: target });
		expect(decideLocalFileAction(link, roots, {}, deps).action).toBe("deny");
	});

	test("denies NTFS alternate data streams and missing files", () => {
		const file = "C:\\Users\\alice\\Projects\\demo\\doc.txt:evil.exe";
		const deps = winDeps({ [roots[0]!]: roots[0]!, [file]: file });
		expect(decideLocalFileAction(file, roots, {}, deps).action).toBe("deny");
		expect(decideLocalFileAction("C:\\Users\\alice\\Projects\\demo\\missing.md", roots, {}, deps).action).toBe("deny");
	});
});

describe("resolveRelativeHref", () => {
	test("resolves relative paths against the workspace/vault base and strips hash/query", () => {
		expect(resolveRelativeHref("docs/setup.md#install", "C:\\Users\\alice\\Projects\\demo", path.win32)).toBe(
			"C:\\Users\\alice\\Projects\\demo\\docs\\setup.md",
		);
		expect(resolveRelativeHref("my%20notes.txt?raw=1", "C:\\Users\\alice\\Documents\\TeezMind", path.win32)).toBe(
			"C:\\Users\\alice\\Documents\\TeezMind\\my notes.txt",
		);
	});

	test("ignores anchors and malformed percent encodings", () => {
		expect(resolveRelativeHref("#section", "C:\\Users\\alice\\Projects\\demo", path.win32)).toBeNull();
		expect(resolveRelativeHref("%E0%A4%A", "C:\\Users\\alice\\Projects\\demo", path.win32)).toBeNull();
	});
});
