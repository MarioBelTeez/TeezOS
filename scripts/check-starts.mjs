/**
 * Open a finished TeezOS and see that it works: a shell runs in its terminal
 * part, the window draws its interface, and it is still open some seconds
 * later. Saves a picture of the window.
 *
 *   node scripts/check-starts.mjs <program> <picture.png> [--window-only]
 *
 * For clean computers such as the ones the workflow runs on: it uses the data
 * folder of whoever runs it, and a TeezOS that is already open gets in its way.
 */

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [given, picture, ...flags] = process.argv.slice(2);
if (!given || !picture) throw new Error("Usage: node scripts/check-starts.mjs <program> <picture.png> [--window-only]");

const program = path.resolve(given);
const PORT = 9333;
const START_MS = 120_000;
const STAYS_OPEN_MS = 8_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The app's program in Node mode, as the `teezos` command uses it, starts a shell through the packed node-pty. */
function checkTerminal() {
	const resources = process.platform === "darwin" ? path.resolve(path.dirname(program), "../Resources") : path.join(path.dirname(program), "resources");
	const code = `
		const pty = require(process.argv[1]);
		const [shell, args] = process.platform === "win32" ? ["cmd.exe", ["/c", "echo pty-works"]] : ["/bin/sh", ["-c", "echo pty-works"]];
		let out = "";
		const shellProcess = pty.spawn(shell, args, { cols: 80, rows: 24 });
		shellProcess.onData((data) => (out += data));
		shellProcess.onExit(() => setTimeout(() => { console.log(out); process.exit(out.includes("pty-works") ? 0 : 1); }, 500));
	`;
	execFileSync(program, ["-e", code, path.join(resources, "app.asar", "node_modules", "node-pty")], {
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
		stdio: "inherit",
		timeout: 60_000,
	});
	console.log("The terminal part runs a shell.");
}

/** A page's DevTools connection: send a command, get its result. */
async function connect(url) {
	const socket = new WebSocket(url);
	await new Promise((done, failed) => {
		socket.onopen = done;
		socket.onerror = () => failed(new Error("Could not connect to the window."));
	});
	const waiting = new Map();
	let last = 0;
	socket.onmessage = ({ data }) => {
		const message = JSON.parse(data);
		if (message.method === "Runtime.exceptionThrown") console.log("Error in the window:", message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
		waiting.get(message.id)?.(message);
		waiting.delete(message.id);
	};
	return (method, params = {}) =>
		new Promise((done, failed) => {
			const id = ++last;
			waiting.set(id, (message) => (message.error ? failed(new Error(message.error.message)) : done(message.result)));
			socket.send(JSON.stringify({ id, method, params }));
		});
}

async function checkWindow() {
	const child = spawn(program, [`--remote-debugging-port=${PORT}`], { stdio: "inherit", detached: process.platform !== "win32" });
	let ended = null;
	child.on("exit", (code, signal) => (ended = `it ended with ${signal ?? code}`));
	child.on("error", (error) => (ended = error.message));
	try {
		const until = Date.now() + START_MS;
		let page = null;
		while (!page) {
			if (ended) throw new Error(`TeezOS did not stay open: ${ended}.`);
			if (Date.now() > until) throw new Error("TeezOS opened no window in time.");
			const pages = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((answer) => answer.json(), () => []);
			page = pages.find((entry) => entry.type === "page" && /index\.html/.test(entry.url)) ?? null;
			await sleep(500);
		}
		const send = await connect(page.webSocketDebuggerUrl);
		await send("Runtime.enable");
		let words = "";
		while (words.length < 20) {
			if (ended) throw new Error(`TeezOS did not stay open: ${ended}.`);
			if (Date.now() > until) throw new Error("The window stayed empty.");
			words = (await send("Runtime.evaluate", { expression: "document.getElementById('root')?.innerText ?? ''", returnByValue: true })).result.value.trim();
			await sleep(500);
		}
		await sleep(STAYS_OPEN_MS);
		if (ended) throw new Error(`TeezOS did not stay open: ${ended}.`);
		const { data } = await send("Page.captureScreenshot", { format: "png" });
		mkdirSync(path.dirname(path.resolve(picture)), { recursive: true });
		writeFileSync(picture, Buffer.from(data, "base64"));
		console.log(`The window opened and stayed open. It says: ${words.replace(/\s+/g, " ").slice(0, 300)}`);
	} finally {
		if (!ended) {
			if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
			else process.kill(-child.pid, "SIGKILL");
		}
	}
}

if (!flags.includes("--window-only")) checkTerminal();
await checkWindow();
process.exit(0);
