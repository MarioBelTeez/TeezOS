/**
 * Programs a connection needs that TeezOS can find, and install when missing.
 * Each download is one pinned release, refused unless its SHA-256 matches.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export type Tool = { readonly command: string; readonly url: string; readonly sha256: string; readonly exe: string };

/** By preset id. Change the version and the checksum together. */
export const TOOLS: Readonly<Record<string, Tool>> = {
	obscura: {
		command: "obscura",
		url: "https://github.com/h4ckf0r0day/obscura/releases/download/v0.3.0/obscura-x86_64-windows.zip",
		sha256: "953de759aef7839876a03423cd905d64ad79a334be28bce4bc1cec642acea579",
		exe: "obscura.exe",
	},
};

export type ToolHost = {
	/** Where TeezOS puts what it installs. */
	readonly root: string;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly platform: string;
	readonly arch: string;
};

export const canInstall = (id: string, host: ToolHost): boolean => Boolean(TOOLS[id]) && host.platform === "win32" && host.arch === "x64";

/** The program's full path: ours, the usual install folder, then PATH. */
export function findTool(id: string, host: ToolHost): string | null {
	const tool = TOOLS[id];
	if (!tool) return null;
	const exe = host.platform === "win32" ? tool.exe : tool.command;
	const local = host.env["LOCALAPPDATA"];
	const folders = [path.join(host.root, id), ...(local ? [path.join(local, "Programs", "Obscura", "bin")] : []), ...(host.env["PATH"] ?? host.env["Path"] ?? "").split(path.delimiter).filter((p) => path.isAbsolute(p))];
	return folders.map((folder) => path.join(folder, exe)).find((file) => existsSync(file)) ?? null;
}

const download = async (url: string): Promise<Buffer> => {
	const response = await fetch(url, { signal: AbortSignal.timeout(5 * 60_000) });
	if (!response.ok) throw new Error(`The download failed (${response.status}).`);
	return Buffer.from(await response.arrayBuffer());
};

/** Windows ships a tar that reads zips; named in full so nothing else on PATH stands in. */
const unzip = async (zip: string, into: string): Promise<void> => {
	await promisify(execFile)(path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", zip, "-C", into], { windowsHide: true });
};

export async function installTool(id: string, host: ToolHost, deps = { download, unzip }): Promise<string> {
	const tool = TOOLS[id];
	if (!tool || !canInstall(id, host)) throw new Error("TeezOS can't install that here.");
	const bytes = await deps.download(tool.url);
	if (createHash("sha256").update(bytes).digest("hex") !== tool.sha256) throw new Error("The download does not match the expected file, so it was not installed.");
	const target = path.join(host.root, id);
	const staging = `${target}.new`;
	rmSync(staging, { recursive: true, force: true });
	mkdirSync(staging, { recursive: true });
	try {
		const zip = path.join(staging, "download.zip");
		writeFileSync(zip, bytes);
		await deps.unzip(zip, staging);
		rmSync(zip);
		if (!existsSync(path.join(staging, tool.exe))) throw new Error("The download did not contain the program.");
		rmSync(target, { recursive: true, force: true });
		renameSync(staging, target);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
	return path.join(target, tool.exe);
}
