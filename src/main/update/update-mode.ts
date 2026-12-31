import { execFile } from "node:child_process";
import path from "node:path";

/**
 * Whether this install can replace itself. Windows can. On Linux only the
 * AppImage can (it is one file the user owns; a .deb belongs to the system).
 * macOS accepts an update only from the developer who signed the app, so a
 * build without a Developer ID can say that a version is out and no more.
 */
export type UpdateMode = "auto" | "manual";

export function updateMode(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>, developerId: boolean): UpdateMode {
	if (platform === "darwin") return developerId ? "auto" : "manual";
	if (platform === "linux") return env["APPIMAGE"] ? "auto" : "manual";
	return "auto";
}

/** Reads `codesign -d --verbose=2`: an ad-hoc signature names no authority. */
export function isDeveloperIdSigned(codesignOutput: string): boolean {
	return /^Authority=Developer ID Application:/m.test(codesignOutput);
}

/** The .app folder around the running program. */
export function appBundle(execPath: string): string {
	return path.posix.resolve(execPath, "../../..");
}

function readDeveloperId(): Promise<boolean> {
	return new Promise((resolve) => {
		// codesign writes what it finds to stderr.
		execFile("/usr/bin/codesign", ["-d", "--verbose=2", appBundle(process.execPath)], { timeout: 10_000 }, (_error, stdout, stderr) => resolve(isDeveloperIdSigned(`${stdout}\n${stderr}`)));
	});
}

export async function readUpdateMode(platform: NodeJS.Platform = process.platform): Promise<UpdateMode> {
	return updateMode(platform, process.env, platform === "darwin" && (await readDeveloperId()));
}
