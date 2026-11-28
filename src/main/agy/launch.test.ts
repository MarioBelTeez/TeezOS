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

	test("other platforms run it directly", () => {
		expect(agyLaunch("/home/u/.local/bin/agy", ["models"], "linux", undefined)).toEqual({ file: "/home/u/.local/bin/agy", args: ["models"], verbatim: false });
	});
});
