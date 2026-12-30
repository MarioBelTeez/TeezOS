import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The `teezos` command the Lead runs in its shell. A thin client: it reads
 * TEEZOS_URL and TEEZOS_TOKEN (set only in the Lead's own process), sends the
 * command to the orchestrator server, and prints the answer. All wording and
 * checks live in the app, so this file never needs to change with them.
 *
 * It runs on TeezOS's own executable in Node mode (ELECTRON_RUN_AS_NODE), so
 * the user needs no Node install. Shims: `teezos.cmd` for cmd/PowerShell,
 * `teezos` (sh) for Git Bash, which Claude Code's Bash tool uses on Windows.
 */

export const CLI_SOURCE = `// TeezOS: the Lead's command. Written by the app; changes are overwritten.
const HELP = \`teezos: TeezOS's command for AIs.
  teezos tools                      connected services (any chat)
  teezos NAME [TOOL [--help | key=value ... | --json '{...}']]   use one
  teezos recall "<query>" [--all] [--limit N]   search past Claude, Codex & Antigravity sessions
  teezos skills [list | view NAME | draft NAME --description "..." "BODY"]   procedural skills ("-" reads stdin)
  teezos checkpoints [list | save "LABEL"]      shadow-git workspace checkpoints
  teezos doctor [--fix]             diagnose AI sign-ins, git/node/gh, vault, skills & temp folders
From the TeezAI Helper or an Orchestrator chat:
  teezos chat                       the chat the user has in front, its latest messages
From a Teez Orchestrator chat only:
  teezos status                     who is ready, models, plan left, your workers
  teezos spawn --agent claude|codex|agy [--model ID] [--effort LEVEL]
               [--workspace NAME] [--worktree[=SLUG]] [--title "name"] "task"   (task "-" reads stdin)
  teezos wait [ID ...] [--timeout SECONDS]   until a worker replies or needs the user
  teezos read ID                    a worker's full reply
  teezos send ID "message"          a follow-up (message "-" reads stdin)
  teezos stop ID                    stop its current turn (tab stays open)
  teezos close ID                   close its tab and free a worker slot
  teezos list                       your workers
  teezos worktrees                  active git worktrees in your workspace
  teezos diff ID                    inspect changes in a worktree worker
  teezos merge ID [--message "..."] merge a worktree worker's branch into the base repo\`;

const url = process.env.TEEZOS_URL;
const token = process.env.TEEZOS_TOKEN;

async function stdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  if (!command || command === "help" || command === "--help" || command === "-h") {
    console.log(HELP);
    return;
  }
  if (!url || !token) {
    console.error("teezos: this only works inside a chat in TeezOS.");
    process.exit(2);
  }
  // A task, message, or skill draft body of "-" is read from stdin; everything else is parsed by TeezOS.
  if ((command === "spawn" || command === "send" || command === "skills") && args.at(-1) === "-") args[args.length - 1] = await stdin();
  let res;
  try {
    res = await fetch(url + "/run", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ args }),
    });
  } catch {
    console.error("teezos: TeezOS is not answering. Is the app still open?");
    process.exit(2);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("teezos: " + (data.error || "HTTP " + res.status));
    process.exit(1);
  }
  if (data.failed) {
    console.error(data.text);
    process.exit(1);
  }
  console.log(data.text ?? "");
}

main();
`;

export type CliPaths = { readonly dir: string; readonly script: string; readonly cmd: string; readonly sh: string };

export function cliPaths(home: string): CliPaths {
	const dir = join(home, ".teezos", "bin");
	return { dir, script: join(dir, "teezos.mjs"), cmd: join(dir, "teezos.cmd"), sh: join(dir, "teezos") };
}

/** Forward slashes: Git Bash and Windows both read them, and no backslash needs escaping. */
const slashes = (path: string): string => path.replace(/\\/g, "/");

export function cmdShim(exe: string, script: string): string {
	return ["@echo off", "setlocal", "set ELECTRON_RUN_AS_NODE=1", `"${exe}" "${script}" %*`, ""].join("\r\n");
}

export function shShim(exe: string, script: string): string {
	const quote = (value: string): string => `'${slashes(value).replace(/'/g, "'\\''")}'`;
	return ["#!/bin/sh", `ELECTRON_RUN_AS_NODE=1 exec ${quote(exe)} ${quote(script)} "$@"`, ""].join("\n");
}

/** Writes the command and its shims; run at every start, so they follow the app's current path. */
export async function installCli(home: string, exe: string): Promise<CliPaths> {
	const paths = cliPaths(home);
	await mkdir(paths.dir, { recursive: true });
	await writeFile(paths.script, CLI_SOURCE, "utf8");
	await writeFile(paths.cmd, cmdShim(exe, paths.script), "utf8");
	await writeFile(paths.sh, shShim(exe, paths.script), "utf8");
	await chmod(paths.sh, 0o755).catch(() => undefined);
	return paths;
}

/** The environment a Lead's process gets: where to call, its token, and the command on PATH. */
export function leadEnv(base: NodeJS.ProcessEnv, url: string, token: string, binDir: string, delimiter: string): Record<string, string> {
	const key = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
	return { TEEZOS_URL: url, TEEZOS_TOKEN: token, [key]: [binDir, base[key] ?? ""].filter(Boolean).join(delimiter) };
}
