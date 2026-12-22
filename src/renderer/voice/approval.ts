/**
 * Spoken approvals in Talk mode: the question TeezOS asks when a tool waits
 * for a yes, and how an answer (English, Italian or French) is understood.
 * Anything not clearly one or the other is `null`, and the card stays for
 * the screen.
 */

export type SpokenDecision = "allow" | "deny";

function normalize(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/['’]/g, "")
		.replace(/[^\p{L}\p{N}\s-]/gu, " ")
		.replace(/-/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Each entry is matched as whole words, in order. Accents and apostrophes are dropped first ("sì" → "si", "don't" → "dont"). */
const ALLOW = [
	"allow", "yes", "yeah", "yep", "yup", "go ahead", "go", "ok", "okay", "sure", "approve", "approved", "do it", "proceed", "run it", "fine",
	"si", "vai", "va bene", "procedi", "consenti", "certo", "fallo", "approva",
	"oui", "vas y", "allez y", "dac", "daccord", "autorise", "accepte", "ouais",
];
const DENY = [
	"deny", "no", "nope", "stop", "dont", "do not", "cancel", "reject", "refuse", "nah", "never",
	"nega", "negato", "ferma", "fermati", "annulla", "non farlo", "assolutamente no",
	"non", "arrete", "annule", "refuse", "pas question",
];
/** Hesitation reads as no answer, whatever else it contains. */
const UNSURE = ["not sure", "dont know", "i dont know", "maybe", "wait", "non lo so", "non so", "forse", "aspetta", "je sais pas", "je ne sais pas", "peut etre", "attends"];

function has(words: readonly string[], phrase: string): boolean {
	const parts = phrase.split(" ");
	for (let i = 0; i + parts.length <= words.length; i++) {
		if (parts.every((part, j) => words[i + j] === part)) return true;
	}
	return false;
}

/** At most this many words: a longer reply is a message, not an answer. */
const MAX_ANSWER_WORDS = 10;

export function matchApproval(text: string): SpokenDecision | null {
	const words = normalize(text).split(" ").filter(Boolean);
	if (words.length === 0 || words.length > MAX_ANSWER_WORDS) return null;
	if (UNSURE.some((p) => has(words, p))) return null;
	const allow = ALLOW.some((p) => has(words, p));
	// "no" inside "go, no wait" or "yes, don't" is a contradiction: ask again.
	const deny = DENY.some((p) => has(words, p));
	if (allow === deny) return null;
	return allow ? "allow" : "deny";
}

const basename = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function firstWords(text: string, n: number): string {
	const words = text.replace(/\s+/g, " ").trim().split(" ");
	return words.length > n ? `${words.slice(0, n).join(" ")} and so on` : words.join(" ");
}

/** What the tool wants to do, in a few spoken words. */
export function approvalSummary(toolName: string, input: Readonly<Record<string, unknown>>): string {
	const n = toolName.toLowerCase();
	const field = (...keys: string[]): string | null => {
		for (const key of keys) {
			const value = input[key];
			if (typeof value === "string" && value.trim()) return value.trim();
		}
		return null;
	};
	const description = field("description");
	if (/bash|shell|command|exec|powershell/.test(n)) {
		const command = field("command", "cmd", "CommandLine");
		if (description) return `run a command: ${firstWords(description, 12)}`;
		return command ? `run a command: ${firstWords(command.split("\n")[0] ?? command, 6)}` : "run a command";
	}
	if (/edit|write|patch|replace|file_change|notebook|create_file/.test(n)) {
		const path = field("file_path", "path", "notebook_path", "TargetFile");
		return path ? `${/write|create/.test(n) ? "write" : "edit"} ${basename(path)}` : "change files";
	}
	if (/web|fetch|url|browse/.test(n)) {
		const url = field("url");
		if (url) {
			try {
				return `open a page on ${new URL(url).hostname.replace(/^www\./, "")}`;
			} catch {
				// fall through
			}
		}
		return "use the web";
	}
	if (n.startsWith("mcp__")) {
		const [, server, tool] = toolName.split("__");
		return `use ${(tool ?? "a tool").replace(/[_-]/g, " ")} from ${(server ?? "a connection").replace(/[_-]/g, " ")}`;
	}
	return `use ${toolName.replace(/[_-]/g, " ")}`;
}

export function approvalPrompt(agentName: string, toolName: string, input: Readonly<Record<string, unknown>>): string {
	return `${agentName} wants to ${approvalSummary(toolName, input).replace(/[`*|<>]/g, "")}. Allow or deny?`;
}

export const ASK_AGAIN = "Sorry, I didn't catch that. Allow or deny?";
export const LEFT_ON_SCREEN = "I'll leave it on the screen for you.";
