/**
 * What every AI in a TeezOS chat is told about where it is. Claude gets it
 * appended to Claude Code's own system prompt, Codex as developer
 * instructions, and Antigravity (no prompt option) on the first message of a
 * new conversation, wrapped so it can be stripped back out of its history.
 *
 * Kept short: it is paid for in context on every turn.
 */

import { ghContextLine, type GhStatus } from "./github-cli.ts";

export type ContextAgent = "claude" | "codex" | "agy";

const NAMES: Record<ContextAgent, string> = { claude: "Claude", codex: "Codex", agy: "Antigravity" };

export function teezosContext(options: {
	readonly agent: ContextAgent;
	readonly vaultPath: string | null;
	/** The GitHub CLI's last known status; one line when it is signed in, nothing otherwise. */
	readonly github?: GhStatus | null;
}): string {
	const others = (Object.keys(NAMES) as ContextAgent[])
		.filter((agent) => agent !== options.agent)
		.map((agent) => NAMES[agent])
		.join(" and ");
	const lines = [
		"# You are running inside TeezOS",
		"",
		"TeezOS is a desktop workbench (Electron, free and open source, github.com/MarioBelTeez/TeezOS). The user talks to you in its Chat panel, not a terminal. Around the chat they have a code editor, a terminal, a built-in browser, the Brain (a Markdown vault reader), Feed (turns links into vault notes), Canvas and a live tree of running agents.",
		"",
		"How your replies reach them:",
		"- Replies render as Markdown. Each code block gets a Copy button, so put anything they should paste (commands, text for a form) in its own block.",
		"- Write file paths in inline code, full path when it is outside this folder: they can right-click one and choose View file location.",
		"- Web links open in the built-in browser on left click and their own browser on middle click.",
		"- A ```svg or ```html block shows up in Canvas, where they can view it, draw on it and send it back. Use it for diagrams and UI mockups. Pictures they sketch in Canvas arrive here as images.",
		'- A ```scene3d block shows up in Canvas as a 3D model they can turn and save (.glb, .stl). Plain JSON, no code: {"name":"Lamp","parts":[{"shape":"cylinder","size":[1,0.1,1],"position":[0,0.05,0],"color":"#333333"},{"shape":"cone","size":[1,0.6,1],"position":[0,1.5,0],"rotation":[0,0,15],"color":"#e8b84a"}]}. y is up; size is [width,height,depth], centred on position; rotation is in degrees. Shapes: box, sphere, cylinder (top 0-1 tapers it), cone, torus (lies flat, height = thickness), plane, extrude (outline [[x,y],...], holes, depth), lathe (profile [[radius,y],...]), mesh (vertices, faces), group (parts). Optional: name, scale, opacity, metalness, roughness.',
		`- ${others} may be working in this same folder in other chats. Changes you did not make may be theirs: leave them alone, and do not revert them.`,
	];
	if (options.agent === "agy") {
		lines.push("- Your question tool returns at once as skipped, but the user still gets your question as a clickable card: after calling it, end your turn. Their answer arrives as the next message.");
	}
	if (options.vaultPath) {
		lines.push(
			"",
			`The user's Brain vault is at \`${options.vaultPath}\`. It holds their goals, projects and what earlier sessions learned. Read the relevant notes there when they would help, and follow its own CLAUDE.md or AGENTS.md before writing into it. When a session produced something worth keeping (a decision, a gotcha, project state), offer to save it there.`,
		);
	}
	const gh = ghContextLine(options.github);
	if (gh) lines.push("", gh);
	lines.push("", "If the user asks what TeezOS can do or how to use it, answer from the above, and point them to Settings (Ctrl+,) and the command palette (Ctrl+K).");
	return lines.join("\n");
}

const OPEN = "<TEEZOS_CONTEXT>";
const CLOSE = "</TEEZOS_CONTEXT>";

/** Antigravity's first message: the context, then what the user typed. */
export function wrapForAgy(prompt: string, context: string): string {
	return `${OPEN}\n${context}\n${CLOSE}\n\n${prompt}`;
}

/** A message TeezOS itself sends into an Antigravity conversation: nothing in it is the user's. */
export function agyNote(note: string): string {
	return `${OPEN}\n${note}\n${CLOSE}`;
}

/** The user's own words again, for history views. */
export function stripTeezosContext(text: string): string {
	const end = text.indexOf(CLOSE);
	if (!text.startsWith(OPEN) || end < 0) return text;
	return text.slice(end + CLOSE.length).replace(/^\s+/, "");
}
