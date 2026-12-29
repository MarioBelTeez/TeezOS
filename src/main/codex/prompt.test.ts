import { describe, expect, it } from "vitest";
import { fits, likeness, pipedAfter, promptOf } from "./prompt.ts";

const like = (own: string, said: string): number => likeness(promptOf(own), promptOf(said));

describe("likeness", () => {
	it.each([
		["Fix  the\r\ntests ", "Fix the tests", 3],
		['Say "hi" to \'all\'', "Say hi to all", 2],
		["Open C:\\\\work\\\\a.ts", "Open C:\\work\\a.ts", 2],
		["Le café — déjà vu", "Le caf? - d?j? vu", 2],
		["Le café ouvre", "Le caf?? ouvre", 2],
		["Le café ouvre", "Le caf\uFFFD ouvre", 2],
		["Le café ouvre", "Le cafÃ© ouvre", 2],
		["Say 👋 now", "Say ?? now", 2],
		["修复测试", "修复测试", 3],
	] as const)("knows %j in %j", (own, said, level) => expect(like(own, said)).toBe(level));

	it.each([
		["Calculate 10+5", "Calculate 10-5"],
		["Read src/a.ts", "Read src-a.ts"],
		["Review the C++ code", "Review the C# code"],
		["Review src/a", "Review src\\a"],
		["un résumé", "un rèsumè"],
		["修复", "修复测试代码"],
		["修复测试", "删除测试"],
		["Is it done?", "Is it done"],
		["Fix the tests", "Fix the tests now"],
		["Le café", "Le caf"],
	])("tells %j from %j", (own, said) => {
		expect(like(own, said)).toBe(0);
		expect(like(said, own)).toBe(0);
	});
});

describe("pipedAfter", () => {
	it("gives the text after the prompt, and nothing for another prompt", () => {
		const said = promptOf("Review `this`\n\n<stdin>\na + b\n</stdin>");
		expect(pipedAfter(promptOf("Review `this`"), said)).toEqual({ level: 3, piped: promptOf("a + b") });
		expect(pipedAfter(promptOf("Review this"), said)).toMatchObject({ level: 2 });
		expect(pipedAfter(promptOf("Review"), said)).toBeNull();
		expect(pipedAfter(promptOf("Review this"), promptOf("Review this"))).toBeNull();
	});
	it("allows a prompt that speaks of <stdin> itself", () => {
		expect(pipedAfter(promptOf("Read <stdin> well"), promptOf("Read <stdin> well\n\n<stdin>\nx\n</stdin>"))?.piped.exact).toBe("x");
	});
});

describe("fits", () => {
	const is = (parts: string[], said: string, pipes = false): boolean => fits(parts, promptOf(said), pipes);
	it("keeps the first words first, the last ones last, and the others in order", () => {
		expect(is(["Review", "for slow loops"], "Review a.ts for slow loops")).toBe(true);
		expect(is(["Review", "for slow loops"], "Please Review a.ts for slow loops")).toBe(false);
		expect(is(["Review", "for slow loops"], "Review a.ts for slow loops now")).toBe(false);
		expect(is(["", "is", "or not", ""], "What is it or not then")).toBe(true);
		expect(is(["", "or not", "is", ""], "What is it or not then")).toBe(false);
		expect(is(["ab", "bc"], "abc")).toBe(false);
	});
	it("allows piped text after the last words only where the command pipes", () => {
		expect(is(["Review", "well"], "Review a well\n\n<stdin>\nx\n</stdin>", true)).toBe(true);
		expect(is(["Review", "well"], "Review a well\n\n<stdin>\nx\n</stdin>")).toBe(false);
	});
});
