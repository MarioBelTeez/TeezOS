import { describe, expect, it } from "vitest";
import { MIRROR_CODEX_NO_IMAGES, MIRROR_PC_NO_IMAGES } from "../../../src/shared/mirror.ts";
import { pcMessageBody, pickImages } from "./chat/attachments.ts";
import { pcImageRefusal } from "./pc-stream.ts";

const file = (type: string) => ({ type });

describe("pickImages", () => {
	it("takes the PC composer's types, up to its count", () => {
		expect(pickImages([file("image/png"), file("image/webp")], 0)).toEqual({ take: [file("image/png"), file("image/webp")], error: null });
		const six = Array.from({ length: 6 }, () => file("image/jpeg"));
		expect(pickImages(six, 0)).toEqual({ take: six.slice(0, 5), error: "At most 5 images per message: the rest were left out." });
		expect(pickImages([file("image/png")], 5)).toEqual({ take: [], error: "At most 5 images per message." });
	});

	it("says when a file is not a picture it can send", () => {
		expect(pickImages([file("image/heic")], 0).error).toMatch(/Only PNG, JPEG, GIF, or WebP/);
		expect(pickImages([file("image/heic"), file("image/gif")], 0)).toEqual({ take: [file("image/gif")], error: "Only PNG, JPEG, GIF, or WebP images are supported: the rest were left out." });
	});
});

describe("pcMessageBody", () => {
	it("is plain text when nothing is attached, so an old server sees what it knows", () => {
		expect(pcMessageBody("hi", [])).toEqual({ text: "hi" });
	});

	it("carries the images without their data: prefix, and the thumbnails as they are", () => {
		const image = { url: "data:image/png;base64,iVBORw0KGgo=", thumb: "data:image/webp;base64,UklGRg==" };
		expect(pcMessageBody("", [image])).toEqual({ text: "", images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }], thumbs: [image.thumb] });
	});
});

describe("pcImageRefusal", () => {
	it("says why the + cannot attach to this chat", () => {
		expect(pcImageRefusal({ agent: "claude", images: true })).toBeNull();
		expect(pcImageRefusal({ agent: "codex", images: true })).toBe(MIRROR_CODEX_NO_IMAGES);
		expect(pcImageRefusal({ agent: "agy", images: false })).toBe(MIRROR_PC_NO_IMAGES);
		expect(pcImageRefusal({ agent: "agy" })).toMatch(/phone server is too old/);
	});
});
