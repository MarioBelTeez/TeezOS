import { describe, expect, it } from "vitest";
import { attemptFor, newCommandId, outcomeOf } from "./pc-send.ts";

describe("attemptFor", () => {
	let n = 0;
	const makeId = () => `id-${++n}`;
	const picture = { url: "data:image/png;base64,AA" };

	it("keeps the id for a retry of the same message, so the PC acts on it once", () => {
		const first = attemptFor(null, "ship it", [picture], makeId);
		expect(attemptFor(first, "ship it", [picture], makeId)).toBe(first);
	});

	it("gives a changed message (text or pictures) a new id", () => {
		const first = attemptFor(null, "ship it", [picture], makeId);
		expect(attemptFor(first, "ship it now", [picture], makeId).id).not.toBe(first.id);
		expect(attemptFor(first, "ship it", [], makeId).id).not.toBe(first.id);
		expect(attemptFor(first, "ship it", [{ ...picture }], makeId).id).not.toBe(first.id);
	});
});

describe("outcomeOf", () => {
	it("only calls a message delivered when the PC confirmed it", () => {
		expect(outcomeOf({ ok: true, data: { delivered: true } })).toBe("delivered");
		// An older PC or phone server: it went out, nothing is known.
		expect(outcomeOf({ ok: true, data: { delivered: null } })).toBe("sent");
		expect(outcomeOf({ ok: true, data: {} })).toBe("sent");
		expect(outcomeOf({ ok: true, data: undefined })).toBe("sent");
	});

	it("offers a retry only when the PC did not confirm", () => {
		expect(outcomeOf({ ok: false, error: "Not delivered", offline: false, status: 504 })).toBe("not-delivered");
		expect(outcomeOf({ ok: false, error: "PC offline", offline: false, status: 409 })).toBe("failed");
		expect(outcomeOf({ ok: false, error: "no signal", offline: true })).toBe("failed");
	});
});

describe("newCommandId", () => {
	it("makes ids the server accepts as command ids", () => {
		expect(newCommandId()).toMatch(/^[\w-]{8,80}$/);
		expect(newCommandId()).not.toBe(newCommandId());
	});
});
