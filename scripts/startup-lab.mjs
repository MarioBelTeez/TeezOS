/**
 * Looks at a startup animation frame by frame, without opening a window:
 *
 *   npx electron scripts/startup-lab.mjs --out <folder> [--animation genesis]
 *     --times 0,0.5,1.2   PNGs of these moments (default: every 0.25 s)
 *     --size 1920x1080    canvas size
 *     --tier high         quality: low, medium or high
 *     --sheet             also one contact sheet of all the moments (needs ffmpeg)
 *     --wav               also the sound
 *     --sound             makes the sound the app ships, scenes/<name>/sound.ogg (needs ffmpeg);
 *                         run it after changing sound.ts, cues.ts or synth.ts
 *     --video [fps]       a video with the sound (needs ffmpeg)
 *     --background #050307
 *     --cost              only prints how long frames, and what comes before them, take
 *
 * Every frame is drawn from its time alone, so the result does not depend on
 * how fast this computer is. Development only.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { app, BrowserWindow } from "electron";
import { createServer } from "vite";

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith("startup-lab.mjs")) + 1);
const has = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
	const value = args[args.indexOf(`--${name}`) + 1];
	return has(name) && value && !value.startsWith("--") ? value : fallback;
};

const root = resolve(import.meta.dirname, "..");
const out = resolve(option("out", join(tmpdir(), "startup-lab")));
const animation = option("animation", "genesis");
const [width, height] = option("size", "1920x1080").split("x").map(Number);
const ffmpeg = (list) => {
	const run = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...list], { stdio: "inherit" });
	if (run.status !== 0) throw new Error("ffmpeg failed");
};

app.setPath("userData", join(tmpdir(), `startup-lab-${process.pid}`));
app.commandLine.appendSwitch("force-device-scale-factor", "1");

async function main() {
	mkdirSync(out, { recursive: true });
	const server = await createServer({
		root: join(root, "src/renderer"),
		configFile: false,
		logLevel: "error",
		cacheDir: join(tmpdir(), `startup-lab-vite-${process.pid}`),
		optimizeDeps: { noDiscovery: true, include: ["three"] },
		server: { port: 0, hmr: false },
	});
	await server.listen();
	const window = new BrowserWindow({ width, height, useContentSize: true, show: false, enableLargerThanScreen: true, webPreferences: { backgroundThrottling: false } });
	window.setContentSize(width, height);
	window.webContents.on("console-message", (event) => {
		if (event.level === "warning" || event.level === "error") console.log(`[page:${event.level}] ${event.message}`);
	});
	const query = new URLSearchParams({ lab: "1", ratio: "1", animation, tier: option("tier", "high"), background: option("background", "#050307") });
	await window.loadURL(`${server.resolvedUrls.local[0]}startup.html?${query}`);
	const run = (code) => window.webContents.executeJavaScript(code);
	const until = Date.now() + 30_000;
	while (!(await run("!!window.__startupLab || !!window.__startupLabError"))) {
		if (Date.now() > until) throw new Error("The animation did not get ready in 30 s");
		await new Promise((done) => setTimeout(done, 50));
	}
	const problem = await run("window.__startupLabError ?? null");
	if (problem) throw new Error(problem);
	const duration = await run("window.__startupLab.duration");
	const image = async (t, type) => Buffer.from((await run(`window.__startupLab.frame(${t}, ${JSON.stringify(type)}, 0.95)`)).split(",")[1], "base64");

	if (has("cost")) {
		const cost = await run(`(() => { const l = window.__startupLab, c = []; for (let k = 0; k < 4; k++) for (let i = 0; i <= 120; i++) { const ms = l.cost(i / 120 * l.duration); if (k) c.push(ms); } return c.sort((a, b) => a - b); })()`);
		const at = (share) => cost[Math.floor(share * (cost.length - 1))].toFixed(2);
		console.log(`cost at ${width}x${height}: median ${at(0.5)} ms, 95 % under ${at(0.95)} ms, longest ${at(1)} ms`);
		console.log(`before it starts: picture ${Math.round(await run("window.__startupLab.prepared"))} ms, sound ${Math.round(await run("window.__startupLab.sounded()"))} ms`);
	} else if ((!has("video") && !has("sound")) || has("times")) {
		const times = has("times") ? option("times", "0").split(",").map(Number) : Array.from({ length: Math.round(duration / 0.25) + 1 }, (_, i) => i * 0.25);
		const files = [];
		for (const t of times) {
			const file = join(out, `${animation}-${t.toFixed(2)}.png`);
			writeFileSync(file, await image(t, "image/png"));
			files.push(file);
		}
		if (has("sheet")) {
			const columns = Math.min(4, files.length);
			const rows = Math.ceil(files.length / columns);
			const cells = files.map((_, i) => `[${i}]scale=640:-2[c${i}]`).join(";");
			const cell = Math.round((640 * height) / width / 2) * 2;
			const layout = files.map((_, i) => `${(i % columns) * 640}_${Math.floor(i / columns) * cell}`).join("|");
			const filter = files.length === 1 ? "[0]scale=640:-2" : `${cells};${files.map((_, i) => `[c${i}]`).join("")}xstack=inputs=${files.length}:layout=${layout}:fill=black`;
			ffmpeg([...files.flatMap((f) => ["-i", f]), "-filter_complex", filter, "-frames:v", "1", join(out, `${animation}-sheet.png`)]);
			console.log(`sheet: ${columns} x ${rows}, times ${times.join(", ")}`);
		}
	}
	const wav = join(out, `${animation}.wav`);
	if (has("wav") || has("video") || has("sound")) writeFileSync(wav, Buffer.from(await run("window.__startupLab.wav()"), "base64"));
	if (has("sound")) {
		const startup = join(root, "src/renderer/startup");
		const scene = join(startup, "scenes", animation);
		// sounds.test.ts looks for this, so a sound cannot fall behind its code.
		const source = [join(startup, "synth.ts"), join(scene, "cues.ts"), join(scene, "sound.ts")].map((f) => readFileSync(f, "utf8").replaceAll("\r\n", "\n")).join("");
		const mark = createHash("sha256").update(source).digest("hex").slice(0, 16);
		ffmpeg(["-i", wav, "-c:a", "libopus", "-b:a", "128k", "-metadata", `made_from=${mark}`, join(scene, "sound.ogg")]);
	}
	if (has("video")) {
		const fps = Number(option("video", "60"));
		const frames = join(out, "frames");
		rmSync(frames, { recursive: true, force: true });
		mkdirSync(frames);
		const count = Math.round((duration + 0.6) * fps);
		for (let i = 0; i < count; i++) writeFileSync(join(frames, `${String(i).padStart(4, "0")}.jpg`), await image(i / fps, "image/jpeg"));
		ffmpeg(["-framerate", String(fps), "-i", join(frames, "%04d.jpg"), "-i", wav, "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-shortest", join(out, `${animation}.mp4`)]);
		rmSync(frames, { recursive: true, force: true });
	}
	console.log(`written to ${out}`);
	await server.close();
}

app.whenReady()
	.then(main)
	.then(() => app.exit(0))
	.catch((error) => {
		console.error(error);
		app.exit(1);
	});
