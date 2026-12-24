/**
 * A model id as a person reads it: "claude-opus-5-6" → "Opus 5.6",
 * "gemini-3.8-flash-high" → "Gemini 3.8 Flash · high", "gpt-5.5-codex" →
 * "GPT-5.5 Codex". Pure and offline (the phone has no model lists), so it
 * goes by the shape of the id; anything it does not recognise is shown as it
 * came, never guessed at. An empty id is the agent's default model.
 */

export type ModelAgent = "claude" | "agy" | "codex";

const AGENT_DEFAULT: Readonly<Record<ModelAgent, string>> = { claude: "Claude default", agy: "Gemini default", codex: "Codex default" };
const CLAUDE_FAMILIES = ["opus", "sonnet", "haiku", "fable"] as const;

const capital = (word: string): string => (word ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word);
const words = (text: string): string => text.split("-").filter(Boolean).map(capital).join(" ");

/** claude-opus-5-6, claude-sonnet-4-5-20250929, claude-3-5-haiku-20241022, claude-sonnet-4-5-thinking. */
const CLAUDE_NEW = /^claude-(opus|sonnet|haiku|fable)(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:-\d{8})?(-thinking)?$/;
const CLAUDE_OLD = /^claude-(\d{1,2})(?:-(\d{1,2}))?-(opus|sonnet|haiku)(?:-\d{8})?$/;
const GEMINI = /^gemini-(\d+(?:\.\d+)?)-([a-z][\w-]*?)(?:-(low|medium|high|xhigh|thinking))?$/;
const GPT = /^gpt-(\d+(?:\.\d+)?)(?:-([a-z][\w-]*))?$/;

function version(major: string | undefined, minor: string | undefined): string {
	if (!major) return "";
	return minor ? ` ${major}.${minor}` : ` ${major}`;
}

export function friendlyModel(model: string, agent?: ModelAgent): string {
	let id = model.trim();
	if (!id || id === "default") return agent ? AGENT_DEFAULT[agent] : "Default";
	let suffix = "";
	const context = /\[(\d+[km])\]$/i.exec(id);
	if (context) {
		suffix = ` (${context[1]!.toUpperCase()})`;
		id = id.slice(0, context.index);
	}
	const lower = id.toLowerCase();

	if ((CLAUDE_FAMILIES as readonly string[]).includes(lower)) return `${capital(lower)}${suffix}`;
	if (lower === "opusplan") return `Opus Plan${suffix}`;
	const fresh = CLAUDE_NEW.exec(lower);
	if (fresh) return `${capital(fresh[1]!)}${version(fresh[2], fresh[3])}${fresh[4] ? " (thinking)" : ""}${suffix}`;
	const old = CLAUDE_OLD.exec(lower);
	if (old) return `${capital(old[3]!)}${version(old[1], old[2])}${suffix}`;

	const gemini = GEMINI.exec(lower);
	if (gemini) return `Gemini ${gemini[1]} ${words(gemini[2]!)}${gemini[3] ? ` · ${gemini[3]}` : ""}${suffix}`;

	const gpt = GPT.exec(lower);
	if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${words(gpt[2])}` : ""}${suffix}`;

	return `${id}${suffix}`;
}
