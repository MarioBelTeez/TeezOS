/**
 * `/council <question>`: the message that has a Teez Orchestrator put one
 * decision to five advisors, each a worker of its own so none sees another's
 * answer, and then judge. Sent as an ordinary message, so the user reads
 * exactly what was asked for.
 */

const ADVISORS: readonly (readonly [string, string])[] = [
	["Contrarian", "argue why this fails: the strongest case against it"],
	["First principles", "question the assumptions and whether this is the right question"],
	["Expansionist", "find the upside being missed and the bigger version of it"],
	["Outsider", "judge it with no background beyond the question, and say what is unclear or odd"],
	["Executor", "say what has to be done to get the end result, what comes first and what blocks it"],
];

export function councilPrompt(question: string): string {
	return [
		"Hold an LLM Council on the question at the end.",
		"",
		"1. Run `teezos status`, then `teezos spawn` one worker per advisor below. Spread them over the AIs that are ready and allowed, on light or middle models. Title each worker after its advisor.",
		...ADVISORS.map(([name, job]) => `   - ${name}: ${job}.`),
		"2. Each task must stand alone: the advisor's job, the question word for word, and the facts it needs. Do not give your own opinion or another advisor's answer. Tell each to answer in under 250 words and to change no files.",
		"3. Wait for all five, read them, then close those workers. If one fails or cannot start, say which and carry on without it.",
		"4. Give your verdict: where they agree, where they disagree and who is right, what you recommend, and the first step. Say which AI played each advisor. Keep it short.",
		"",
		"Question:",
		question.trim(),
	].join("\n");
}
