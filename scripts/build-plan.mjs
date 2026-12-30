/**
 * What `npm run package` and `npm run release` build on each system, and which
 * files a release must hold before it is published. Pure, so it is tested on
 * any system (build-plan.test.ts).
 *
 * Each system builds its own: a .dmg can only be made on a Mac, and the Linux
 * build needs node-pty compiled for Linux.
 */

/** @typedef {"win" | "mac" | "linux"} Target */

/** @type {readonly Target[]} */
export const TARGETS = ["win", "mac", "linux"];

/**
 * @param {NodeJS.Platform} platform
 * @returns {Target}
 */
export function hostTarget(platform) {
	if (platform === "win32") return "win";
	return platform === "darwin" ? "mac" : "linux";
}

/**
 * electron-builder's arguments for this system.
 *
 * A Mac without a signing certificate signs "ad hoc" (identity "-"): Apple
 * silicon refuses to run a program with no signature at all. It is not set in
 * package.json because there it would win over a real certificate.
 *
 * @param {NodeJS.Platform} platform
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {string[]}
 */
export function builderArgs(platform, env) {
	const target = hostTarget(platform);
	const certificate = env["CSC_LINK"] || env["CSC_NAME"];
	return [`--${target}`, ...(target === "mac" && !certificate ? ["-c.mac.identity=-"] : [])];
}

/**
 * The files the updater and the download page need from one system's build.
 * The names follow package.json's artifactName.
 *
 * @param {Target} target
 * @param {string} product
 * @param {string} version
 * @returns {string[]}
 */
export function releaseAssets(target, product, version) {
	if (target === "win") {
		// The installer is uploaded with its spaces turned into dashes.
		const installer = `${product}-Setup-${version}.exe`;
		return ["latest.yml", installer, `${installer}.blockmap`];
	}
	if (target === "mac") {
		return ["latest-mac.yml", ...["x64", "arm64"].flatMap((arch) => ["dmg", "zip"].map((ext) => `${product}-${version}-mac-${arch}.${ext}`))];
	}
	return ["latest-linux.yml", `${product}-${version}-linux-x86_64.AppImage`, `${product}-${version}-linux-amd64.deb`];
}

/**
 * Which systems' files must be in the release before it is published:
 * RELEASE_PLATFORMS ("win,mac,linux"), or Windows alone on Windows, or Windows
 * and this one elsewhere (a release without a Windows build would become the
 * latest one, and every Windows install would look for a file that is not there).
 *
 * @param {string | undefined} value
 * @param {Target} host
 * @returns {Target[]}
 */
export function releaseTargets(value, host) {
	const asked = (value ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
	const unknown = asked.filter((name) => !TARGETS.some((target) => target === name));
	if (unknown.length > 0) throw new Error(`RELEASE_PLATFORMS: unknown ${unknown.join(", ")}. Use ${TARGETS.join(", ")}.`);
	const wanted = asked.length > 0 ? asked : ["win", host];
	return TARGETS.filter((target) => wanted.includes(target));
}
