import { describe, expect, it } from "vitest";
import { MIRROR_CODEX_NO_IMAGES } from "../../shared/mirror.ts";
import { planRemoteSend, REMOTE_BAD_IMAGES } from "./remote-send.ts";

const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13));
const THUMB = `data:image/webp;base64,${btoa("RIFF\x24\x00\x00\x00WEBPVP8 ")}`;
const send = (extra: Record<string, unknown>) => ({ type: "send" as const, chatId: "c1", text: "look", ...extra });

describe("planRemoteSend", () => {
	it("passes text alone through, as before", () => {
		expect(planRemoteSend(send({}), "claude")).toEqual({ ok: true, text: "look", images: [], shown: [] });
	});

	it("gives the agent the images and the chat the phone's thumbnails", () => {
		const plan = planRemoteSend(send({ images: [{ mediaType: "image/png", data: PNG }], thumbs: [THUMB] }), "agy");
		expect(plan).toEqual({ ok: true, text: "look", images: [{ mediaType: "image/png", data: PNG }], shown: [THUMB] });
	});

	it("shows the images themselves when the phone sent no thumbnails", () => {
		const plan = planRemoteSend(send({ text: "", images: [{ mediaType: "image/png", data: PNG }] }), "claude");
		expect(plan).toEqual({ ok: true, text: "", images: [{ mediaType: "image/png", data: PNG }], shown: [`data:image/png;base64,${PNG}`] });
	});

	it("refuses pictures for Codex with a notice, but not its text", () => {
		expect(planRemoteSend(send({ images: [{ mediaType: "image/png", data: PNG }] }), "codex")).toEqual({ ok: false, notice: MIRROR_CODEX_NO_IMAGES });
		expect(planRemoteSend(send({}), "codex")).toMatchObject({ ok: true, text: "look" });
	});

	it("checks the images again with the composer's rules", () => {
		const svg = [{ mediaType: "image/png", data: btoa("<svg xmlns=") }];
		expect(planRemoteSend(send({ images: svg }), "claude")).toEqual({ ok: false, notice: REMOTE_BAD_IMAGES });
		expect(planRemoteSend(send({ images: Array.from({ length: 6 }, () => ({ data: PNG })) }), "claude")).toEqual({ ok: false, notice: REMOTE_BAD_IMAGES });
	});

	it("refuses an empty message", () => {
		expect(planRemoteSend(send({ text: "  " }), "claude")).toMatchObject({ ok: false });
	});
});
