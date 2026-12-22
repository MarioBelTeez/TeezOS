import { describe, expect, test } from "vitest";
import { buildSummaryBody, cleanSummary, createSummarizer, pickFastModel, SUMMARY_SYSTEM } from "./summarize.ts";

describe("pickFastModel", () => {
	test("prefers a small instant model over the big ones", () => {
		const models = [{ id: "openai/gpt-oss-120b", label: "" }, { id: "llama-3.1-8b-instant", label: "" }, { id: "openai/gpt-oss-20b", label: "" }];
		expect(pickFastModel(models)).toBe("llama-3.1-8b-instant");
		expect(pickFastModel([{ id: "openai/gpt-oss-120b", label: "" }, { id: "openai/gpt-oss-20b", label: "" }])).toBe("openai/gpt-oss-20b");
		expect(pickFastModel([])).toBeNull();
	});
});

describe("buildSummaryBody", () => {
	test("a strict spoken-summary prompt and a short answer", () => {
		const body = JSON.parse(buildSummaryBody("m", "x".repeat(20_000)));
		expect(body.messages[0]).toEqual({ role: "system", content: SUMMARY_SYSTEM });
		expect(SUMMARY_SYSTEM).toMatch(/2 or 3 short spoken sentences/);
		expect(SUMMARY_SYSTEM).toMatch(/no markdown/);
		expect(body.messages[1].content.length).toBe(12_000);
		expect(body.max_completion_tokens).toBeLessThanOrEqual(200);
	});
});

describe("cleanSummary", () => {
	test("takes out markdown that slipped through", () => {
		expect(cleanSummary("**Done.** I fixed the `build`.\n- Tests pass.")).toBe("Done. I fixed the build. Tests pass.");
	});
});

describe("createSummarizer", () => {
	test("lists models once, then asks for the summary", async () => {
		const calls: string[] = [];
		const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
			calls.push(url);
			if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [{ id: "llama-3.1-8b-instant" }] }), { status: 200 });
			expect(JSON.parse(init.body as string).model).toBe("llama-3.1-8b-instant");
			return new Response(JSON.stringify({ choices: [{ message: { content: "I fixed it. Tests pass." } }] }), { status: 200 });
		};
		const summarize = createSummarizer(fetchFn, () => "gsk_test_key_123");
		expect(await summarize("long text")).toEqual({ ok: true, text: "I fixed it. Tests pass." });
		expect(await summarize("long text")).toEqual({ ok: true, text: "I fixed it. Tests pass." });
		expect(calls.filter((u) => u.endsWith("/models"))).toHaveLength(1);
	});

	test("no key, or Groq failing, is a message the caller falls back on", async () => {
		expect(await createSummarizer(async () => new Response(""), () => null)("x")).toMatchObject({ ok: false });
		const down = async (): Promise<Response> => new Response("{}", { status: 500 });
		expect(await createSummarizer(down, () => "gsk_test_key_123")("x")).toMatchObject({ ok: false });
	});
});
