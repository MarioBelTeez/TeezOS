/**
 * `/learn [topic]`: prompts the active chat's AI to distill a reusable
 * procedural skill (`SKILL.md` following the agentskills.io layout) from what
 * was solved in this session and save it as a reviewed draft via
 * `teezos skills draft`.
 */

export function learnPrompt(topic?: string): string {
	const focus = topic?.trim();
	return [
		focus
			? `Distill what we learned about "${focus}" into a reusable procedural skill draft.`
			: "Distill the reusable workflow, fix, or pattern from this conversation into a procedural skill draft.",
		"",
		"1. Pick a concise kebab-case skill name (`[a-z0-9-]`, max 40 chars) and a clear one-sentence `description` explaining when an AI should load it.",
		"2. Write clean Markdown body sections (no YAML frontmatter in the body; TeezOS adds frontmatter automatically):",
		"   - `## When to Use`: concrete triggers and symptoms.",
		"   - `## Procedure`: exact step-by-step workflow and commands.",
		"   - `## Pitfalls`: subtle traps discovered and how to avoid them.",
		"   - `## Verification`: how to prove the task succeeded.",
		'3. Save the draft using `teezos skills draft <name> --description "<when to use>" "<markdown body>"` (or pass `-` as the body argument and pipe the Markdown on stdin). Do not include secrets, personal paths, or machine-specific usernames.',
		"4. Reply with the draft name and a short summary so I can review and install it in Settings -> Skills.",
	].join("\n");
}
