import { describe, expect, test } from "vitest";
import { audioExtension, TRANSCRIBE_MODEL, TRANSCRIBE_URL, transcribeAudio } from "./transcribe.ts";

const AUDIO = new Uint8Array([1, 2, 3]);
const answer = (status: number, body: unknown): typeof fetch =>
	(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;

describe("audioExtension", () => {
	test("reads MediaRecorder's types, codecs and all", () => {
		expect(audioExtension("audio/webm;codecs=opus")).toBe("webm");
		expect(audioExtension("audio/mp4")).toBe("m4a");
		expect(audioExtension("video/webm")).toBeNull();
		expect(audioExtension("")).toBeNull();
	});
});

describe("transcribeAudio", () => {
	test("sends the recording to Groq Whisper with the key and returns the trimmed text", async () => {
		let seen: { url: string; init: RequestInit } | null = null;
		const fetchImpl = (async (url: string, init: RequestInit) => {
			seen = { url, init };
			return new Response(JSON.stringify({ text: "  hello there  " }), { status: 200 });
		}) as unknown as typeof fetch;
		expect(await transcribeAudio(AUDIO, "audio/webm;codecs=opus", "gsk_test", fetchImpl)).toEqual({ ok: true, text: "hello there" });
		expect(seen!.url).toBe(TRANSCRIBE_URL);
		expect((seen!.init.headers as Record<string, string>)["authorization"]).toBe("Bearer gsk_test");
		const form = seen!.init.body as FormData;
		expect(form.get("model")).toBe(TRANSCRIBE_MODEL);
		expect((form.get("file") as File).name).toBe("dictation.webm");
	});

	test("no key, an empty or foreign recording never reach the network", async () => {
		const never = (async () => {
			throw new Error("fetched");
		}) as typeof fetch;
		expect(await transcribeAudio(AUDIO, "audio/webm", null, never)).toMatchObject({ ok: false, message: expect.stringContaining("Groq key") });
		expect(await transcribeAudio(new Uint8Array(), "audio/webm", "k", never)).toMatchObject({ ok: false });
		expect(await transcribeAudio(AUDIO, "image/png", "k", never)).toMatchObject({ ok: false });
	});

	test("Groq's refusals become messages a person can act on", async () => {
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", answer(401, {}))).toMatchObject({ ok: false, message: expect.stringContaining("refused the key") });
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", answer(429, {}))).toMatchObject({ ok: false, message: expect.stringContaining("rate limit") });
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", answer(500, {}))).toEqual({ ok: false, message: "Groq answered 500." });
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", answer(200, "not json"))).toMatchObject({ ok: false });
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", answer(200, { text: "   " }))).toEqual({ ok: false, message: "No speech was heard." });
	});

	test("a network failure is a message, not a throw", async () => {
		const offline = (async () => {
			throw new Error("ENOTFOUND");
		}) as typeof fetch;
		expect(await transcribeAudio(AUDIO, "audio/webm", "k", offline)).toEqual({ ok: false, message: "Groq could not be reached: ENOTFOUND" });
	});
});
