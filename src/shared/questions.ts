/**
 * The questions an agent asks (Claude's `AskUserQuestion`, Antigravity's `ask_question`),
 * read into one shape. Shared by the desktop's QuestionCard and the phone's PC chats.
 */

export type NormalizedOption = {
	readonly label: string;
	readonly description?: string | undefined;
};

export type NormalizedQuestion = {
	readonly question: string;
	readonly header?: string | undefined;
	readonly multiSelect: boolean;
	readonly options: readonly NormalizedOption[];
};

/**
 * A headless Antigravity run cannot ask anyone: `ask_question` comes back at
 * once as empty "A1:", "A2:" lines (sometimes under timestamps). That is not an
 * answer, so the card must stay open for the user.
 */
export function isBlankAnswers(result: string): boolean {
	const lines = result.split("\n").map((line) => line.trim()).filter((line) => line && !/^(Created|Completed) At:/.test(line));
	return lines.length > 0 && lines.every((line) => /^A\d+:( User Skipped)?$/.test(line));
}

/** Parses either Claude's `AskUserQuestion` or Antigravity's `ask_question` input shape. */
export function parseQuestionInput(input: Readonly<Record<string, unknown>>): readonly NormalizedQuestion[] {
	const raw = input["questions"];
	if (!Array.isArray(raw)) return [];
	const questions: NormalizedQuestion[] = [];
	for (const item of raw) {
		if (typeof item !== "object" || item === null) continue;
		const rec = item as Record<string, unknown>;
		const question = typeof rec["question"] === "string" ? rec["question"].trim() : "";
		if (!question) continue;
		const header = typeof rec["header"] === "string" ? rec["header"].trim() : undefined;
		const multiSelect = rec["multiSelect"] === true || rec["is_multi_select"] === true;
		const options: NormalizedOption[] = [];
		if (Array.isArray(rec["options"])) {
			for (const opt of rec["options"]) {
				if (typeof opt === "string") {
					if (opt.trim()) options.push({ label: opt.trim() });
				} else if (typeof opt === "object" && opt !== null) {
					const optRec = opt as Record<string, unknown>;
					const label = typeof optRec["label"] === "string" ? optRec["label"].trim() : "";
					const description = typeof optRec["description"] === "string" ? optRec["description"].trim() : undefined;
					if (label) options.push({ label, description });
				}
			}
		}
		questions.push({ question, header, multiSelect, options });
	}
	return questions;
}
