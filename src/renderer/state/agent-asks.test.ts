import { describe, expect, test } from "vitest";
import { nextAsking } from "./agent-asks.ts";

const text = { kind: "text" };
const approval = (decision: string) => ({ kind: "approval", decision });
const none: ReadonlySet<string> = new Set();

describe("nextAsking", () => {
	test("a chat with an open approval waits for the user until it is answered", () => {
		const before = { a: { cards: [text] }, b: { cards: [text] } };
		const asked = { ...before, a: { cards: [text, approval("pending")] } };
		const asking = nextAsking(none, asked, before);
		expect([...asking]).toEqual(["chat:a"]);
		expect([...nextAsking(asking, { ...asked, a: { cards: [text, approval("allow")] } }, asked)]).toEqual([]);
		expect([...nextAsking(asking, { ...asked, a: { cards: [text, approval("expired")] } }, asked)]).toEqual([]);
	});
	test("a streamed token gives back the same set, without reading the cards", () => {
		const cards = { length: 400, some: () => expect.unreachable("read the cards") } as unknown as readonly { kind: string }[];
		const before = { a: { cards: { ...cards, length: 400 } as typeof cards } };
		expect(nextAsking(none, { a: { cards } }, before)).toBe(none);
	});
	test("other cards of a waiting chat change nothing", () => {
		const before = { a: { cards: [approval("pending")] } };
		const asking = new Set(["chat:a"]);
		expect(nextAsking(asking, { a: { cards: [approval("pending"), text] } }, before)).toBe(asking);
	});
	test("a closed chat no longer waits", () => {
		expect([...nextAsking(new Set(["chat:a"]), {}, { a: { cards: [approval("pending")] } })]).toEqual([]);
	});
});
