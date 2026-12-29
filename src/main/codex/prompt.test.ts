import { describe, expect, it } from "vitest";
import { fits, likeness, matchOf, promptOf } from "./prompt.ts";

const like = (own: string, said: string): number => likeness(promptOf(own), promptOf(said));

describe("likeness", () => {
	it.each([
		["Fix  the\r\ntests ", "Fix the tests", 3],
		['Say "hi" to \'all\'', "Say hi to all", 2],
		["Open C:\\\\work\\\\a.ts", "Open C:\\work\\a.ts", 2],
		["Le café du port — déjà vu", "Le caf? du port - d?j? vu", 2],
		["Le café du port ouvre", "Le caf?? du port ouvre", 2],
		["Le café du port ouvre", "Le caf\uFFFD du port ouvre", 2],
		["Le café", "Le cafÃ©", 2],
		["Say 👋 to everyone now", "Say ?? to everyone now", 2],
		["修复测试", "修复测试", 3],
	] as const)("knows %j in %j", (own, said, level) => expect(like(own, said)).toBe(level));

	it.each([
		["Calculate 10+5", "Calculate 10-5"],
		["Read src/a.ts", "Read src-a.ts"],
		["Review the C++ code", "Review the C# code"],
		["Review src/a", "Review src\\a"],
		["un résumé", "un rèsumè"],
		["修复", "修复测试代码"],
		["لخص الكود", "مراجعة الكود"],
		["لخص الكود", "??? ?????"],
		["修复测试", "????"],
		["修复测试", "删除测试"],
		["Is it done?", "Is it done"],
		["Fix the tests", "Fix the tests now"],
		["Le café", "Le caf"],
	])("tells %j from %j", (own, said) => {
		expect(like(own, said)).toBe(0);
		expect(like(said, own)).toBe(0);
	});
});

describe("fits", () => {
	const is = (parts: string[], said: string): boolean => fits(parts, promptOf(said));
	it("keeps the first words first, the last ones last, and the others in order", () => {
		expect(is(["Review", "for slow loops"], "Review a.ts for slow loops")).toBe(true);
		expect(is(["Review", "for slow loops"], "Please Review a.ts for slow loops")).toBe(false);
		expect(is(["Review", "for slow loops"], "Review a.ts for slow loops now")).toBe(false);
		expect(is(["", "is", "or not", ""], "What is it or not then")).toBe(true);
		expect(is(["", "or not", "is", ""], "What is it or not then")).toBe(false);
		expect(is(["ab", "bc"], "abc")).toBe(false);
	});
});

describe("matchOf", () => {
	const said = promptOf("Review `this`\n\n<stdin>\na + b\n</stdin>");
	const of = (words: string | string[], files: string[] = [], pipes = true, prompt = said) => matchOf(typeof words === "string" ? promptOf(words) : words, files.map(promptOf), pipes, prompt);
	it("tells the prompt from what was piped, and nothing for another prompt", () => {
		expect(of("Review `this`")).toEqual({ level: 3, piped: promptOf("a + b"), file: -1 });
		expect(of("Review this")).toMatchObject({ level: 2 });
		expect(of(["Review", ""], [], true, promptOf("Review that"))).toEqual({ level: 2, piped: null, file: -1 });
		expect(of(["", "this"])).toMatchObject({ piped: promptOf("a + b") });
		expect(of("Review")).toBeNull();
		expect(of("Review this", [], false)).toBeNull();
	});
	it("holds both to what is known of them", () => {
		expect(of("Review this", ["c", "a + b"])).toMatchObject({ file: 1 });
		expect(of(["Review", ""], ["a + b"])).toMatchObject({ file: 0 });
		expect(of("Review this", ["a - b"])).toBeNull();
		expect(of("Review this", ["a + b"], true, promptOf("Review this"))).toBeNull();
	});
	it("allows a prompt that speaks of <stdin> itself", () => {
		expect(of("Read <stdin> well", [], true, promptOf("Read <stdin> well\n\n<stdin>\nx\n</stdin>"))?.piped?.exact).toBe("x");
	});
});
