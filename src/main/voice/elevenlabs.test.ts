import { describe, expect, test } from "vitest";
import { buildSpeakRequest, listElevenVoices, speakEleven } from "./elevenlabs.ts";
import { DEFAULT_ELEVEN_VOICE, ELEVEN_MODEL } from "../../shared/voice.ts";

const KEY = "sk_0123456789abcdef0123456789abcdef";

describe("buildSpeakRequest", () => {
	test("streams Flash v2.5 audio for the voice, with the key in a header", () => {
		const { url, init } = buildSpeakRequest("Hello.", "abcDEF12345678", KEY, 1.1);
		expect(url).toBe("https://api.elevenlabs.io/v1/text-to-speech/abcDEF12345678/stream?output_format=mp3_44100_128");
		expect((init.headers as Record<string, string>)["xi-api-key"]).toBe(KEY);
		const body = JSON.parse(init.body as string);
		expect(body).toMatchObject({ text: "Hello.", model_id: ELEVEN_MODEL, voice_settings: { speed: 1.1 } });
		expect(init.redirect).toBe("error");
	});

	test("a voice id that could change the URL falls back to the default voice; speed is clamped", () => {
		const { url, init } = buildSpeakRequest("Hi", "../../v1/user", KEY, 3);
		expect(url).toContain(`/text-to-speech/${DEFAULT_ELEVEN_VOICE}/stream`);
		expect(JSON.parse(init.body as string).voice_settings.speed).toBe(1.2);
	});
});

describe("speakEleven", () => {
	test("returns the audio bytes", async () => {
		let seen = "";
		const fetchImpl = async (url: string): Promise<Response> => {
			seen = url;
			return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
		};
		const result = await speakEleven("Hello.", "abcDEF12345678", KEY, 1, fetchImpl);
		expect(result).toEqual({ ok: true, audio: new Uint8Array([1, 2, 3]), mime: "audio/mpeg" });
		expect(seen).toContain("abcDEF12345678");
	});

	test("no key or no text never reaches the network", async () => {
		const never = async (): Promise<Response> => {
			throw new Error("fetched");
		};
		expect(await speakEleven("Hi", "x", null, 1, never)).toMatchObject({ ok: false, message: expect.stringContaining("needs a key") });
		expect(await speakEleven("   ", "x", KEY, 1, never)).toMatchObject({ ok: false });
		expect(await speakEleven("a".repeat(5000), "x", KEY, 1, never)).toMatchObject({ ok: false });
	});

	test("refusals become messages; the key never appears in one", async () => {
		const status = (code: number) => async (): Promise<Response> => new Response("{}", { status: code });
		expect(await speakEleven("Hi", "x", KEY, 1, status(401))).toMatchObject({ ok: false, message: expect.stringContaining("refused the key") });
		expect(await speakEleven("Hi", "x", KEY, 1, status(402))).toMatchObject({ ok: false, message: expect.stringContaining("credits") });
		const leaky = async (): Promise<Response> => {
			throw new Error(`connect failed for ${KEY}`);
		};
		const failed = await speakEleven("Hi", "x", KEY, 1, leaky);
		expect(failed.ok).toBe(false);
		expect(JSON.stringify(failed)).not.toContain(KEY);
	});
});

describe("listElevenVoices", () => {
	test("keeps voices with a usable id and a name", async () => {
		const fetchImpl = async (): Promise<Response> =>
			new Response(JSON.stringify({ voices: [{ voice_id: "abcDEF12345678", name: "George" }, { voice_id: "../bad", name: "Bad" }, { name: "No id" }] }), { status: 200 });
		expect(await listElevenVoices(KEY, fetchImpl)).toEqual({ ok: true, voices: [{ id: "abcDEF12345678", name: "George" }] });
	});
});
