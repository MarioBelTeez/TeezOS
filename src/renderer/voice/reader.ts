import type { Card } from "../chat/reduce.ts";
import { takeSentences, toolPhrase, type ToolCall } from "./speakable.ts";

/**
 * Follows one chat's cards as they change and says what to speak. Only what
 * arrives after the reader starts is spoken: turning "speak replies" on in
 * the middle of an answer starts from where the answer is now.
 *
 * "stream" mode speaks each sentence as soon as it is complete. "turn" mode
 * (Talk) collects the whole turn and hands it over at the end, so a long
 * answer can be summarized instead of read out in full.
 */

export type ReaderMode = "stream" | "turn";
export type ApprovalCard = Extract<Card, { kind: "approval" }>;

export type ReaderView = { readonly cards: readonly Card[]; readonly running: boolean; readonly streamingId: string | null };

export type ReaderOutput = {
	/** Sentences to speak now (stream mode). */
	readonly utterances: string[];
	/** The turn just ended (turn mode): its prose and what its tools did. */
	readonly turnDone: { readonly prose: string; readonly tools: string } | null;
	/** You sent a message or stopped the turn: whatever is being said should stop. */
	readonly interrupted: boolean;
	/** Approvals that started waiting since the last update. */
	readonly approvals: ApprovalCard[];
};

export class ReplyReader {
	#mode: ReaderMode;
	readonly #offsets = new Map<string, number>();
	readonly #seen = new Set<string>();
	#tools: ToolCall[] = [];
	#prose: string[] = [];
	#running: boolean;

	constructor(view: ReaderView, mode: ReaderMode) {
		this.#mode = mode;
		this.#running = view.running;
		for (const card of view.cards) {
			if (card.kind === "assistant") this.#offsets.set(card.id, card.text.length);
			else this.#seen.add(card.id);
		}
	}

	get mode(): ReaderMode {
		return this.#mode;
	}

	setMode(mode: ReaderMode): void {
		this.#mode = mode;
	}

	update(view: ReaderView): ReaderOutput {
		const utterances: string[] = [];
		const approvals: ApprovalCard[] = [];
		let interrupted = false;
		let turnDone: ReaderOutput["turnDone"] = null;

		for (const card of view.cards) {
			if (card.kind === "assistant") {
				const from = this.#offsets.get(card.id) ?? 0;
				const final = !view.running || card.id !== view.streamingId;
				const { sentences, upTo } = takeSentences(card.text, from, final);
				this.#offsets.set(card.id, upTo);
				if (sentences.length === 0) continue;
				if (this.#mode === "stream") {
					const tools = toolPhrase(this.#tools);
					if (tools) utterances.push(tools);
					this.#tools = [];
					utterances.push(...sentences);
				} else this.#prose.push(...sentences);
				continue;
			}
			if (this.#seen.has(card.id)) continue;
			this.#seen.add(card.id);
			switch (card.kind) {
				case "user":
				case "cancelled":
					interrupted = true;
					this.#tools = [];
					this.#prose = [];
					break;
				case "tool":
					this.#tools.push({ name: card.name, input: card.input });
					break;
				case "approval":
					if (card.decision === "pending") approvals.push(card);
					break;
				default:
					break;
			}
		}

		if (this.#running && !view.running) {
			const tools = toolPhrase(this.#tools);
			if (this.#mode === "stream") {
				if (tools) utterances.push(tools);
			} else if (!interrupted) {
				turnDone = { prose: this.#prose.join(" "), tools };
			}
			this.#tools = [];
			this.#prose = [];
		}
		this.#running = view.running;
		return { utterances, turnDone, interrupted, approvals };
	}
}
