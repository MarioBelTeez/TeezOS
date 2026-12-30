/** After `npm install` on a Mac: node-pty's helper gets the executable bit its package lacks (see pty-files.cjs). */

const path = require("node:path");
const { makeHelpersExecutable } = require("./pty-files.cjs");

if (process.platform === "darwin") makeHelpersExecutable(path.join(__dirname, "..", "node_modules", "node-pty"));
