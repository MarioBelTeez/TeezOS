import { describe, expect, test } from "vitest";
import { isLikelyNoise, opening, splitSentences, takeSentences, toSpeakable, toolPhrase } from "./speakable.ts";

describe("toSpeakable", () => {
	test("keeps prose, drops code blocks, tables and rules", () => {
		const md = [
			"## Done",
			"",
			"I changed **two** things:",
			"",
			"```ts",
			"const a = 1;",
			"```",
			"",
			"| file | change |",
			"|---|---|",
			"| a.ts | x |",
			"",
			"---",
			"- Fixed the *build*",
			"- Added tests",
		].join("\n");
		expect(toSpeakable(md)).toBe("Done. I changed two things: Fixed the build. Added tests.");
	});

	test("links say their text; URLs, paths and math are dropped", () => {
		expect(toSpeakable("See [the docs](https://example.com/x) or https://foo.dev/bar now.")).toBe("See the docs or now.");
		expect(toSpeakable("I edited src/main/voice/transcribe.ts and C:\\Users\\me\\notes.md today.")).toBe("I edited and today.");
		expect(toSpeakable("The cost is $x^2$ per run.")).toBe("The cost is per run.");
	});

	test("inline code: a word is read, a command or path is not", () => {
		expect(toSpeakable("Call `useDictation` then run `npm run build`.")).toBe("Call useDictation then run.");
		expect(toSpeakable("Rename `my_var`.")).toBe("Rename my var.");
	});

	test("an unclosed code block hides the rest", () => {
		expect(toSpeakable("Here:\n```\ncode")).toBe("Here:");
	});

	test("a line of symbols says nothing", () => {
		expect(toSpeakable("***\n> \n")).toBe("");
	});
});

describe("splitSentences", () => {
	test("splits on sentence ends but not on e.g. or numbers", () => {
		expect(splitSentences("It works. Really? Yes! e.g. this one stays. Version 2. Done")).toEqual([
			"It works.",
			"Really?",
			"Yes!",
			"e.g. this one stays.",
			"Version 2. Done",
		]);
	});
});

describe("takeSentences: a reply arriving in pieces", () => {
	test("speaks finished sentences only, then the rest when final", () => {
		const first = takeSentences("Hello there. I am wri", 0, false);
		expect(first.sentences).toEqual(["Hello there."]);
		const second = takeSentences("Hello there. I am writing now. And", first.upTo, false);
		expect(second.sentences).toEqual(["I am writing now."]);
		const last = takeSentences("Hello there. I am writing now. And done", second.upTo, true);
		expect(last.sentences).toEqual(["And done."]);
		expect(last.upTo).toBe("Hello there. I am writing now. And done".length);
	});

	test("waits at an open code block and resumes after it", () => {
		const text1 = "Run this:\n```bash\nnpm te";
		const a = takeSentences(text1, 0, false);
		expect(a.sentences).toEqual(["Run this:"]);
		const text2 = `${text1}st\n\`\`\`\nThen it passes.\nNext`;
		const b = takeSentences(text2, a.upTo, false);
		expect(b.sentences).toEqual(["Then it passes."]);
	});

	test("a finished line counts even without a full stop", () => {
		expect(takeSentences("# Summary\nmore", 0, false).sentences).toEqual(["Summary."]);
	});

	test("a table row being written is not spoken", () => {
		expect(takeSentences("| a | b. c ", 0, false).sentences).toEqual([]);
	});
});

describe("toolPhrase", () => {
	test("counts edited files, commands and reads; never reads the calls", () => {
		expect(
			toolPhrase([
				{ name: "Edit", input: { file_path: "a.ts" } },
				{ name: "Edit", input: { file_path: "a.ts" } },
				{ name: "Write", input: { file_path: "b.ts" } },
				{ name: "Bash", input: { command: "rm -rf /" } },
				{ name: "Read", input: {} },
				{ name: "TodoWrite", input: {} },
			]),
		).toBe("Edited 2 files, ran a command and looked at a file.");
		expect(toolPhrase([{ name: "run_command", input: {} }, { name: "run_command", input: {} }])).toBe("Ran 2 commands.");
		expect(toolPhrase([{ name: "TodoWrite", input: {} }])).toBe("");
	});
});

describe("opening and noise", () => {
	test("opening keeps whole sentences up to the limit", () => {
		expect(opening("One two. Three four. Five six.", 12)).toBe("One two.");
	});

	test("Whisper's stock phrases on silence are noise", () => {
		expect(isLikelyNoise("Thank you.")).toBe(true);
		expect(isLikelyNoise("Sottotitoli creati dalla comunità Amara.org")).toBe(true);
		expect(isLikelyNoise("Run the tests please")).toBe(false);
	});
});
