import { listGroqModels, GROQ_HOST } from "../feed/engines/groq.ts";
import { apiRequest, isFailure } from "../feed/engines/http.ts";
import type { FetchFn } from "../feed/net.ts";
import type { ModelInfo } from "../../shared/feed-engine.ts";

/**
 * Talk mode: a long reply is spoken as two or three sentences, written by a
 * small fast model on Groq (the Feed key). The full reply stays on screen.
 */

/** Small and quick first: this is a paraphrase, not reasoning. */
const FAST: readonly RegExp[] = [/llama-3\.1-8b-instant/, /gpt-oss-20b/, /llama-3\.3-70b-versatile/, /8b|20b|instant/];
/** A reply longer than this is cut before it is sent; the start carries the gist. */
export const MAX_SUMMARY_INPUT = 12_000;

export const SUMMARY_SYSTEM =
	"You turn a written answer from a coding assistant into what it would say out loud. " +
	"Reply with 2 or 3 short spoken sentences, at most 60 words, in the same language as the answer. " +
	"Plain text only: no markdown, no lists, no code, no file paths, no URLs. " +
	"Say what was done or found and anything the listener must decide. Do not mention that this is a summary.";

export function pickFastModel(models: readonly ModelInfo[]): string | null {
	for (const pattern of FAST) {
		const found = models.find((m) => pattern.test(m.id));
		if (found) return found.id;
	}
	return models[0]?.id ?? null;
}

export function buildSummaryBody(model: string, text: string): string {
	return JSON.stringify({
		model,
		messages: [
			{ role: "system", content: SUMMARY_SYSTEM },
			{ role: "user", content: text.slice(0, MAX_SUMMARY_INPUT) },
		],
		temperature: 0.3,
		max_completion_tokens: 200,
	});
}

/** Anything markdown-like that slipped through is taken out before it is spoken. */
export function cleanSummary(text: string): string {
	return text
		.replace(/```[\s\S]*?```/g, "")
		.replace(/[*_`#>|]/g, "")
		.replace(/^\s*[-•]\s+/gm, "")
		.replace(/\s+/g, " ")
		.trim();
}

export type SummaryResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string };

export function createSummarizer(fetchFn: FetchFn, key: () => string | null): (text: string) => Promise<SummaryResult> {
	let model: string | null = null;
	return async (text) => {
		const secret = key();
		if (!secret) return { ok: false, message: "No Groq key." };
		if (!model) {
			const list = await listGroqModels(fetchFn, secret);
			if (!list.ok) return { ok: false, message: list.error };
			model = pickFastModel(list.models);
			if (!model) return { ok: false, message: "Groq lists no chat model." };
		}
		const reply = await apiRequest(
			fetchFn,
			`https://${GROQ_HOST}/openai/v1/chat/completions`,
			{ method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: buildSummaryBody(model, text) },
			{ host: GROQ_HOST, timeoutMs: 15_000, maxBytes: 256 * 1024, secret },
		);
		if (isFailure(reply)) return { ok: false, message: reply.error };
		if (reply.status !== 200) {
			// The model may have been retired: pick again next time.
			if (reply.status === 404 || reply.status === 400) model = null;
			return { ok: false, message: `Groq answered ${reply.status}.` };
		}
		let data: unknown;
		try {
			data = JSON.parse(reply.body);
		} catch {
			return { ok: false, message: "Groq's answer was not readable." };
		}
		const choices = data && typeof data === "object" ? (data as { choices?: unknown }).choices : undefined;
		const first = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } } | undefined) : undefined;
		const content = typeof first?.message?.content === "string" ? cleanSummary(first.message.content) : "";
		return content ? { ok: true, text: content } : { ok: false, message: "Groq returned no text." };
	};
}
