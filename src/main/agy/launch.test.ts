import { describe, expect, test } from "vitest";
import { agyLaunch } from "./launch.ts";

const AGY = "C:\\Users\\someone\\AppData\\Local\\agy\\bin\\agy.exe";

describe("agyLaunch", () => {
	test("on Windows the call goes through cmd.exe so a child of agy shares its hidden console", () => {
		const launch = agyLaunch(AGY, ["-p", "/usage", "--output-format", "json"], "win32", "C:\\Windows\\System32\\cmd.exe");
		expect(launch).toEqual({
			file: "C:\\Windows\\System32\\cmd.exe",
			args: ["/d", "/s", "/c", `""${AGY}" -p /usage --output-format json"`],
			verbatim: true,
		});
	});

	test("a path with a space is quoted as a whole", () => {
		const launch = agyLaunch("C:\\Users\\Some One\\agy\\bin\\agy.exe", ["models"], "win32", undefined);
		expect(launch.file).toBe("cmd.exe");
		expect(launch.args[3]).toBe(`""C:\\Users\\Some One\\agy\\bin\\agy.exe" models"`);
	});

	test("anything cmd.exe would act on is run directly instead of through it", () => {
		for (const path of ['C:\\x&y\\agy.exe', "C:\\x%PATH%\\agy.exe", 'C:\\x"y\\agy.exe', "C:\\a|b\\agy.exe", "C:\\a^b\\agy.exe", "agy.exe", "\\\\server\\share\\agy.exe"]) {
			expect(agyLaunch(path, ["models"], "win32", undefined), path).toEqual({ file: path, args: ["models"], verbatim: false });
		}
		for (const arg of ["a b", "x&y", "$(id)", '"q"']) {
			expect(agyLaunch(AGY, [arg], "win32", undefined).verbatim, arg).toBe(false);
		}
	});

	test("a chat turn's arguments go through too: paths in quotes, -p= as a word", () => {
		const launch = agyLaunch(AGY, ["--add-dir", "C:\\Users\\Some One\\project", "--model", "gemini-3.8-flash-high", "--conversation", "0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d", "-p="], "win32", "cmd.exe");
		expect(launch.verbatim).toBe(true);
		expect(launch.args[3]).toBe(`""${AGY}" --add-dir "C:\\Users\\Some One\\project" --model gemini-3.8-flash-high --conversation 0b6f9c3e-1d2a-4f5b-8c7d-9e0f1a2b3c4d -p="`);
	});

	test("a path ending in a backslash, or a drive root, is run directly (the backslash would escape the quote)", () => {
		for (const dir of ["C:\\work\\", "C:\\"]) {
			expect(agyLaunch(AGY, ["--add-dir", dir], "win32", undefined).verbatim, dir).toBe(false);
		}
	});

	test("a path argument with something cmd.exe would act on is run directly", () => {
		for (const dir of ["C:\\a&b", "C:\\x%TEMP%", "C:\\a|b", 'C:\\a"b']) {
			expect(agyLaunch(AGY, ["--add-dir", dir], "win32", undefined).verbatim, dir).toBe(false);
		}
	});

	test("other platforms run it directly", () => {
		expect(agyLaunch("/home/u/.local/bin/agy", ["models"], "linux", undefined)).toEqual({ file: "/home/u/.local/bin/agy", args: ["models"], verbatim: false });
	});
});
