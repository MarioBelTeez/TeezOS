/**
 * Build and publish a release to GitHub.
 *
 * electron-builder uploads the installer and its blockmap in parallel, and each
 * upload creates the GitHub release when it is missing. The second one gets
 * "422 Published releases must have a valid tag" and the build aborts with the
 * installer half sent — seen on 0.2.0, 0.2.1 and 0.2.2. Creating the release
 * first (with `gh`) leaves nothing to race over; electron-builder then only
 * uploads into it.
 *
 * The release is created as a **draft** and published only once latest.yml and
 * the installer are in it. Published first, it was "Latest" with no latest.yml
 * for about a minute (0.3.6), and an app checking then got "Cannot find
 * latest.yml in the release". (package.json's publish.releaseType is "draft"
 * so electron-builder uploads into the draft instead of skipping it.)
 *
 * Each system builds its own files, so a release for more than one of them is
 * made in several runs, all into the same draft. RELEASE_PLATFORMS names the
 * systems it must hold before it is published; every run but the last leaves
 * the draft and says what is still missing:
 *   RELEASE_PLATFORMS=win,mac,linux npm run release   (on each of the three)
 * Without it, a run on Windows publishes once the Windows files are in, as it
 * always has, and a run elsewhere wants the Windows files as well as its own.
 *
 * macOS: with a Developer ID certificate (CSC_LINK and CSC_KEY_PASSWORD) and
 * APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID set, electron-builder
 * signs and notarizes. Without them the app is signed ad hoc: it runs once the
 * user allows it, and it cannot update itself (src/main/update/update-mode.ts).
 *
 * Needs `gh` logged in, and GH_TOKEN for electron-builder:
 *   GH_TOKEN=$(gh auth token) npm run release
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { builderArgs, hostTarget, releaseAssets, releaseTargets } from "./build-plan.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const { version } = pkg;
// The installer is named after the product (TeezAI until 0.3.7, TeezOS since).
const productName = pkg.build.productName;
// Where every installed copy looks for updates (package.json build.publish).
const repo = "MarioBelTeez/TeezOS";
const tag = `v${version}`;
// The branch the release tag is cut from; main unless a release ships from its feature branch first.
const target = process.env["RELEASE_TARGET"] || "main";
const host = hostTarget(process.platform);
const wanted = releaseTargets(process.env["RELEASE_PLATFORMS"], host);

if (!process.env["GH_TOKEN"]) {
	console.error("GH_TOKEN is not set. Run: GH_TOKEN=$(gh auth token) npm run release");
	process.exit(1);
}

// gh is an executable; npx is a .cmd on Windows and needs the shell (whose
// unquoted arguments split on spaces, so only plain words go through it).
const run = (command, args, shell = false) => execFileSync(command, args, { stdio: "inherit", shell });

let existing = null;
try {
	existing = JSON.parse(execFileSync("gh", ["release", "view", tag, "-R", repo, "--json", "isDraft"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
} catch {
	// Not there yet.
}
// electron-builder only uploads into a draft, and would skip a published release without failing.
if (existing && !existing.isDraft && host !== "win") {
	console.error(`${tag} is already published. Build with "npm run package" and add the files with "gh release upload ${tag}", the latest-${host}.yml last.`);
	process.exit(1);
}
if (!existing) run("gh", ["release", "create", tag, "-R", repo, "--draft", "--target", target, "--title", version, "--notes", `${productName} ${version}`]);

run("npx", ["electron-builder", ...builderArgs(process.platform, process.env), "--publish", "always"], process.platform === "win32");

// Publish only a complete release.
const assets = JSON.parse(execFileSync("gh", ["release", "view", tag, "-R", repo, "--json", "assets"], { encoding: "utf8" })).assets;
const uploaded = (name) => assets.some((asset) => asset.name === name && asset.state === "uploaded" && asset.size > 0);
const missingFor = (name) => releaseAssets(name, productName, version).filter((asset) => !uploaded(asset));
const missing = wanted.flatMap(missingFor);
if (missing.length > 0) {
	if (missingFor(host).length === 0) {
		console.log(`${tag} stays a draft: this system's files are in, still missing ${missing.join(", ")}.`);
		process.exit(0);
	}
	console.error(`Not publishing ${tag}: missing ${missing.join(", ")}. The draft is still there; fix and re-run.`);
	process.exit(1);
}
run("gh", ["release", "edit", tag, "-R", repo, "--draft=false", "--latest"]);
console.log(`Published ${tag}.`);
