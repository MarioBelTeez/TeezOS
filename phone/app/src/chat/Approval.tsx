import { useState, type ReactNode } from "react";
import type { Card } from "../../../../src/renderer/chat/reduce.ts";
import type { NormalizedQuestion } from "../../../../src/shared/questions.ts";
import { answerInput, questionsOf } from "../pc-stream.ts";

export type Approve = (requestId: string, decision: "allow" | "deny", updatedInput?: Record<string, unknown>) => void;

type ApprovalCard = Card & { kind: "approval" };

/** The one detail worth seeing before allowing a tool: the command, the file, the URL. */
function detailOf(input: Readonly<Record<string, unknown>>): string {
	for (const key of ["command", "file_path", "path", "url", "pattern", "query", "description"]) {
		const value = input[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	const text = JSON.stringify(input);
	return text === "{}" ? "" : text;
}

const SETTLED: Readonly<Record<Exclude<ApprovalCard["decision"], "pending">, string>> = { allow: "Allowed", deny: "Denied", expired: "No longer waiting" };

/** Questions with their options as buttons; `onSubmit` gets one answer per question (several joined by ", "). */
export function QuestionForm({ questions, onSubmit, onSkip }: { questions: readonly NormalizedQuestion[]; onSubmit: (answers: Record<string, string>) => void; onSkip?: () => void }): ReactNode {
	const [answers, setAnswers] = useState<Record<string, string[]>>({});
	const pick = (question: string, label: string, multi: boolean): void =>
		setAnswers((current) => {
			const was = current[question] ?? [];
			const next = multi ? (was.includes(label) ? was.filter((l) => l !== label) : [...was, label]) : [label];
			return { ...current, [question]: next };
		});
	const complete = questions.every((q) => (answers[q.question]?.length ?? 0) > 0);
	const submit = (): void => {
		const flat: Record<string, string> = {};
		for (const q of questions) flat[q.question] = (answers[q.question] ?? []).join(", ");
		onSubmit(flat);
	};
	return (
		<div className="flex flex-col gap-3 border-l-2 border-violet px-3 py-2">
			{questions.map((q) => (
				<div key={q.question} className="flex flex-col gap-2">
					<p className="text-[16px]">
						{q.header ? <span className="font-mono text-[12px] text-muted">{q.header} · </span> : null}
						{q.question}
					</p>
					<div className="flex flex-wrap gap-2">
						{q.options.map((option) => {
							const chosen = answers[q.question]?.includes(option.label) ?? false;
							return (
								<button
									key={option.label}
									type="button"
									aria-pressed={chosen}
									onClick={() => pick(q.question, option.label, q.multiSelect)}
									className={`min-h-11 rounded-xl border px-3 text-left text-[15px] ${chosen ? "border-red-hot bg-surface-2" : "border-border"}`}
								>
									{option.label}
								</button>
							);
						})}
					</div>
				</div>
			))}
			<div className="flex gap-2">
				<button type="button" disabled={!complete} onClick={submit} className="btn-hot h-11 flex-1 rounded-xl font-display text-[20px] tracking-wider disabled:opacity-40">
					Answer
				</button>
				{onSkip ? (
					<button type="button" onClick={onSkip} className="h-11 rounded-xl border border-border px-4 font-display text-[20px] tracking-wider">
						Skip
					</button>
				) : null}
			</div>
		</div>
	);
}

/** A PC chat waiting on an approval or a question: answered from here, as if at the PC. */
export function ApprovalView({ card, onApprove }: { card: ApprovalCard; onApprove?: Approve }): ReactNode {
	if (card.decision !== "pending" || !onApprove) {
		const state = card.decision === "pending" ? "Waiting at the PC" : SETTLED[card.decision];
		return (
			<p className="border-l-2 border-border px-3 py-1 font-mono text-[13px] text-muted">
				{card.toolName} · {state}
			</p>
		);
	}
	const questions = questionsOf(card.toolName, card.input);
	if (questions.length > 0) {
		return (
			<QuestionForm
				questions={questions}
				onSubmit={(answers) => onApprove(card.requestId, "allow", answerInput(card.input, answers))}
				onSkip={() => onApprove(card.requestId, "deny")}
			/>
		);
	}
	const detail = detailOf(card.input);
	return (
		<div className="flex flex-col gap-2 border-l-2 border-amber px-3 py-2">
			<p className="text-[16px]">
				Allow <span className="font-mono">{card.toolName}</span>?
			</p>
			{detail ? <pre className="max-h-40 overflow-auto rounded-lg bg-surface-2 p-2 font-mono text-[12px] whitespace-pre-wrap break-all">{detail}</pre> : null}
			<div className="flex gap-2">
				<button type="button" onClick={() => onApprove(card.requestId, "allow")} className="btn-hot h-11 flex-1 rounded-xl font-display text-[20px] tracking-wider">
					Allow
				</button>
				<button type="button" onClick={() => onApprove(card.requestId, "deny")} className="h-11 flex-1 rounded-xl border border-border font-display text-[20px] tracking-wider">
					Deny
				</button>
			</div>
		</div>
	);
}
