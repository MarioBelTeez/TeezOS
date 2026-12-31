/**
 * node-pty's native part, per system: which files a build needs, and the one
 * that must be executable. npm's package carries ready builds for Windows and
 * macOS; for Linux it is compiled by `npm install`.
 *
 * On macOS a shell is started through a small program, spawn-helper. The
 * package ships it without its executable bit, and every terminal then fails
 * with "posix_spawnp failed".
 */

const fs = require("node:fs");
const path = require("node:path");

/** Relative to node-pty's folder. */
function ptyFiles(platform, arch) {
	if (platform === "darwin") return [`prebuilds/darwin-${arch}/pty.node`, `prebuilds/darwin-${arch}/spawn-helper`];
	if (platform === "linux") return ["build/Release/pty.node"];
	return [`prebuilds/win32-${arch}/conpty.node`];
}

/** The files that are not there. */
function missingPtyFiles(ptyDir, platform, arch, exists = fs.existsSync) {
	return ptyFiles(platform, arch).filter((file) => !exists(path.join(ptyDir, file)));
}

/** Makes every spawn-helper under node-pty's folder executable; returns how many there are. */
function makeHelpersExecutable(ptyDir) {
	const prebuilds = path.join(ptyDir, "prebuilds");
	if (!fs.existsSync(prebuilds)) return 0;
	const helpers = fs.readdirSync(prebuilds).map((name) => path.join(prebuilds, name, "spawn-helper")).filter((file) => fs.existsSync(file));
	for (const file of helpers) fs.chmodSync(file, 0o755);
	return helpers.length;
}

module.exports = { ptyFiles, missingPtyFiles, makeHelpersExecutable };
