import type { Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config.ts";
import { createPhoneServer } from "../http.ts";
import { createTranscribeRoute, MAX_DICTATION_BYTES, NO_GROQ_KEY } from "./transcribe.ts";

const json = { "tailscale-user-login": "owner@github", "content-type": "application/json" };
let dir: string;
let server: Server;
let base: string;
let key: string | null;
let groq: ReturnType<typeof vi.fn>;

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "phone-transcribe-"));
	key = "gsk_test";
	groq = vi.fn(async () => new Response(JSON.stringify({ text: " Ship the build. " }), { status: 200 }));
	server = createPhoneServer({ ...loadConfig({ TEEZ_PHONE_LOGIN: "owner@github" }), appDir: dir, port: 0 }, [createTranscribeRoute({ groqKey: () => key, fetch: groq as unknown as typeof fetch })]);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterEach(async () => {
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
	await rm(dir, { recursive: true, force: true });
});

const audio = Buffer.from("fake m4a bytes").toString("base64");
const post = (body: unknown, headers: Record<string, string> = json) => fetch(`${base}/api/transcribe`, { method: "POST", headers, body: JSON.stringify(body) });

describe("POST /api/transcribe", () => {
	it("sends an iPhone recording to Whisper on Groq with the server's key and returns the text", async () => {
		const res = await post({ audio, mime: "audio/mp4" });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ text: "Ship the build." });
		const [url, init] = groq.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
		expect((init.headers as Record<string, string>).authorization).toBe("Bearer gsk_test");
		const form = init.body as FormData;
		expect(form.get("model")).toBe("whisper-large-v3-turbo");
		const file = form.get("file") as File;
		expect(file.name).toBe("dictation.m4a");
		expect(Buffer.from(await file.arrayBuffer()).toString()).toBe("fake m4a bytes");
	});

	it("says clearly when the server has no Groq key", async () => {
		key = null;
		const res = await post({ audio, mime: "audio/webm;codecs=opus" });
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: NO_GROQ_KEY });
		expect(groq).not.toHaveBeenCalled();
	});

	it("refuses what is not audio Whisper reads, bad base64, and nothing at all", async () => {
		expect((await post({ audio, mime: "video/quicktime" })).status).toBe(415);
		expect((await post({ audio, mime: "" })).status).toBe(415);
		expect((await post({ audio: "not base64!", mime: "audio/mp4" })).status).toBe(400);
		expect((await post({ audio: "", mime: "audio/mp4" })).status).toBe(400);
		expect(groq).not.toHaveBeenCalled();
	});

	it("refuses a recording over the size limit", async () => {
		const big = Buffer.alloc(MAX_DICTATION_BYTES + 3).toString("base64");
		expect((await post({ audio: big, mime: "audio/mp4" })).status).toBe(413);
		expect(groq).not.toHaveBeenCalled();
	});

	it("passes Groq's refusals on, pointing at the PC for the key", async () => {
		groq.mockResolvedValueOnce(new Response("{}", { status: 401 }));
		const res = await post({ audio, mime: "audio/mp4" });
		expect(res.status).toBe(502);
		expect(((await res.json()) as { error: string }).error).toMatch(/Settings → Feed on the PC/);
		groq.mockResolvedValueOnce(new Response(JSON.stringify({ text: "" }), { status: 200 }));
		expect(((await (await post({ audio, mime: "audio/mp4" })).json()) as { error: string }).error).toBe("No speech was heard.");
	});

	it("needs the tailnet login and a same-site JSON request, like every route", async () => {
		expect((await post({ audio, mime: "audio/mp4" }, { "content-type": "application/json" })).status).toBe(403);
		expect((await post({ audio, mime: "audio/mp4" }, { ...json, origin: "https://evil.example" })).status).toBe(403);
		expect((await fetch(`${base}/api/transcribe`, { headers: json })).status).toBe(405);
		expect(groq).not.toHaveBeenCalled();
	});
});
