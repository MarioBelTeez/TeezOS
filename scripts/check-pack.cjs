/**
 * electron-builder afterPack hook: refuse to make an installer whose app.asar is
 * missing runtime dependencies.
 *
 * electron-builder decides what goes into node_modules by walking the dependency
 * tree, and when that walk fails it drops packages without failing the build.
 * Built from a git worktree whose node_modules was a junction, it shipped only
 * the app's direct dependencies: public 0.4.0 crashed on launch without fs-extra,
 * and private 1.0.5 without zod (12 packages in the asar instead of ~180). The
 * updater then installed the broken build, which can't update itself again
 * because it dies before the updater runs.
 *
 * This walks the production dependency tree from the project's own node_modules
 * (the same resolution Node does at runtime) and checks that every installed
 * package appears in the asar. It runs after packing
 * and before the installer is built or anything is published, so a throw here
 * stops `npm run package` and `npm run release` with nothing uploaded.
 *
 * It also checks that node-pty's native part for the target is there (without
 * it the app opens and every terminal fails), and on macOS makes its helper
 * executable. This is before signing, so the signature covers it.
 */

const fs = require("node:fs");
const path = require("node:path");
const { listPackage } = require("@electron/asar");
const { makeHelpersExecutable, missingPtyFiles } = require("./pty-files.cjs");

/** electron-builder's Arch enum, by number. */
const ARCH = ["ia32", "x64", "armv7l", "arm64", "universal"];

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

/** Where Node would load `name` from when required inside `fromDir` (a package dir, relative to the project). */
function resolveInstalled(projectDir, fromDir, name) {
	let dir = fromDir;
	for (;;) {
		const candidate = path.posix.join(dir, "node_modules", name);
		if (fs.existsSync(path.join(projectDir, candidate, "package.json"))) return candidate;
		if (dir === "" || dir === ".") return null;
		// Climb out of the enclosing node_modules/<pkg> (or node_modules/@scope/pkg).
		const parts = dir.split("/");
		const at = parts.lastIndexOf("node_modules");
		if (at < 0) return null;
		dir = parts.slice(0, at).join("/");
	}
}

/** Names of every package the app needs at runtime. */
function expectedPackages(projectDir) {
	const root = readJson(path.join(projectDir, "package.json")) ?? {};
	const seen = new Set();
	const queue = Object.keys(root.dependencies ?? {}).map((name) => ({ name, from: "" }));
	while (queue.length > 0) {
		const { name, from } = queue.shift();
		const dir = resolveInstalled(projectDir, from, name);
		if (dir === null || seen.has(dir)) continue; // not installed: an unmet optional/peer dependency
		seen.add(dir);
		// dependencies only: electron-builder never ships peer-only packages (react is
		// bundled by vite; the agent SDK's @anthropic-ai/sdk peer isn't loaded), and a
		// good build runs without them.
		const pkg = readJson(path.join(projectDir, dir, "package.json")) ?? {};
		for (const child of Object.keys(pkg.dependencies ?? {})) queue.push({ name: child, from: dir });
	}
	return [...new Set([...seen].map(packageName))].sort();
}

/** "node_modules/a/node_modules/@s/b" -> "@s/b" */
function packageName(dir) {
	const parts = dir.split("/");
	const at = parts.lastIndexOf("node_modules");
	return parts.slice(at + 1).join("/");
}

/**
 * Matched by name, not path: electron-builder re-hoists nested copies (1.0.4
 * shipped electron-updater's semver at the top level), so a path check flags good
 * builds. A failed walk drops whole packages, which a name check still catches.
 */
function checkPack(projectDir, asarPath) {
	const shipped = new Set();
	for (const entry of listPackage(asarPath, {})) {
		const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/.exec(entry.replace(/\\/g, "/"));
		if (match) shipped.add(match[1]);
	}
	const expected = expectedPackages(projectDir);
	const missing = expected.filter((name) => !shipped.has(name));
	return { expected: expected.length, missing };
}

module.exports = async function afterPack(context) {
	const projectDir = context.packager.projectDir;
	// Inside TeezOS.app/Contents on macOS, next to the program elsewhere.
	const resources = context.packager.getResourcesDir(context.appOutDir);
	const asarPath = path.join(resources, "app.asar");
	const { expected, missing } = checkPack(projectDir, asarPath);
	if (missing.length > 0) {
		const shown = missing.slice(0, 15).join("\n  ");
		const more = missing.length > 15 ? `\n  ...and ${missing.length - 15} more` : "";
		throw new Error(
			`app.asar is missing ${missing.length} of ${expected} runtime packages:\n  ${shown}${more}\n` +
				"The app would crash on launch. If node_modules is a junction (a git worktree), replace it with a real `npm ci` and build again.",
		);
	}
	console.log(`  • check-pack: all ${expected} runtime packages are in app.asar`);

	const ptyDir = path.join(`${asarPath}.unpacked`, "node_modules", "node-pty");
	const arch = ARCH[context.arch];
	const absent = missingPtyFiles(ptyDir, context.electronPlatformName, arch);
	if (absent.length > 0) {
		throw new Error(
			`node-pty has no build for ${context.electronPlatformName}-${arch} (${absent.join(", ")}), so no terminal would open. ` +
				"On Linux it is compiled by `npm ci`, which needs Python, make and a C++ compiler.",
		);
	}
	if (context.electronPlatformName === "darwin") makeHelpersExecutable(ptyDir);
};

module.exports.checkPack = checkPack;
