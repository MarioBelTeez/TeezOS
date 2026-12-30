/**
 * Where the About page and the Discord profile button send people. One place,
 * so a moved repo or a new invite is a one-line change.
 */

export const GITHUB_REPO = "https://github.com/MarioBelTeez/TeezOS";
/** The BelTeez Studio Discord server: feedback and chat with the developer. */
export const DISCORD_INVITE = "https://discord.gg/3FBZdMJe8m";

/** A new GitHub issue with the version and system already filled in. */
export function bugReportUrl(info: { readonly version: string; readonly electron: string; readonly platform: string }): string {
	const body = [
		"**What happened?**",
		"",
		"",
		"**What did you expect?**",
		"",
		"",
		"**Steps to reproduce**",
		"1. ",
		"",
		"---",
		`TeezOS ${info.version} · Electron ${info.electron} · ${info.platform}`,
	].join("\n");
	const params = new URLSearchParams({ labels: "bug", body });
	return `${GITHUB_REPO}/issues/new?${params.toString()}`;
}

/** The projects TeezOS is built on. */
export const CREDITS: readonly { readonly name: string; readonly what: string; readonly url: string }[] = [
	{ name: "Claude Code", what: "Agent", url: "https://code.claude.com" },
	{ name: "Codex", what: "Agent", url: "https://github.com/openai/codex" },
	{ name: "Antigravity", what: "Agent", url: "https://antigravity.google" },
	{ name: "Electron", what: "App shell", url: "https://www.electronjs.org" },
	{ name: "React", what: "Interface", url: "https://react.dev" },
	{ name: "Monaco Editor", what: "Code editor", url: "https://microsoft.github.io/monaco-editor/" },
	{ name: "xterm.js", what: "Terminal", url: "https://xtermjs.org" },
	{ name: "node-pty", what: "Terminal", url: "https://github.com/microsoft/node-pty" },
	{ name: "Dockview", what: "Panels", url: "https://dockview.dev" },
	{ name: "Tailwind CSS", what: "Styling", url: "https://tailwindcss.com" },
	{ name: "Lucide", what: "Icons", url: "https://lucide.dev" },
	{ name: "KaTeX", what: "Math", url: "https://katex.org" },
	{ name: "three.js", what: "3D in Canvas", url: "https://threejs.org" },
	{ name: "react-markdown", what: "Markdown", url: "https://github.com/remarkjs/react-markdown" },
	{ name: "d3-force", what: "Brain graph", url: "https://d3js.org/d3-force" },
	{ name: "Zustand", what: "State", url: "https://zustand.docs.pmnd.rs" },
	{ name: "obsidian-skills", what: "Brain skills", url: "https://github.com/kepano/obsidian-skills" },
	{ name: "QMD", what: "Brain search", url: "https://github.com/tobi/qmd" },
	{ name: "Kokoro", what: "Local voice, Apache-2.0", url: "https://huggingface.co/hexgrad/Kokoro-82M" },
	{ name: "eSpeak NG", what: "Kokoro pronunciation, GPL-3.0", url: "https://github.com/espeak-ng/espeak-ng" },
	{ name: "AivisSpeech: まお", what: "Mochi's voice (©Oz Chat/Trippy, CV: ねゆたろ), ACML 1.0", url: "https://hub.aivis-project.com/aivm-models/a59cb814-0083-4369-8542-f51a29e72af7" },
	{ name: "Mochiy Pop One", what: "Mochi's lettering, OFL 1.1", url: "https://fonts.google.com/specimen/Mochiy+Pop+One" },
	{ name: "ONNX Runtime", what: "Runs the voice model", url: "https://onnxruntime.ai" },
	{ name: "UI SFX", what: "Interface sound engine, MIT / CC0", url: "https://github.com/romainsimon/uisfx" },
	{ name: "Paper Shaders", what: "Halftone & dither shaders, Apache-2.0", url: "https://github.com/paper-design/shaders" },
	{ name: "simplex-noise", what: "Procedural surface grain, MIT", url: "https://github.com/jwagner/simplex-noise.js" },
	{ name: "Mochiy Pop One", what: "Mochi startup letterforms, OFL-1.1", url: "https://github.com/fontdasu/MochiyPop" },
	{ name: "AivisSpeech (まお)", what: "Mochi startup voice cue, ACML-1.0", url: "https://github.com/Aivis-Project/ACML" },
];
