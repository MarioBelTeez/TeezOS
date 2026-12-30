/**
 * Build the installers of the system this runs on into release/, without
 * publishing anything. Extra arguments go to electron-builder, for example
 * `npm run package -- --dir` for the unpacked app only.
 */

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { builderArgs } from "./build-plan.mjs";

const cli = createRequire(import.meta.url).resolve("electron-builder/cli.js");
execFileSync(process.execPath, [cli, ...builderArgs(process.platform, process.env), "--publish", "never", ...process.argv.slice(2)], { stdio: "inherit" });
