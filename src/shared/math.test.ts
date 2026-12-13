import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { normalizeMathDelimiters, REMARK_MATH_OPTIONS } from "./math.ts";

/** The `math` / `inlineMath` node types remark-math produced for this text. */
function mathNodeTypes(text: string): string[] {
	const tree = unified().use(remarkParse).use(remarkMath, REMARK_MATH_OPTIONS).parse(normalizeMathDelimiters(text));
	const found: string[] = [];
	const walk = (node: { type: string; children?: unknown[] }): void => {
		if (node.type === "math" || node.type === "inlineMath") found.push(node.type);
		for (const child of node.children ?? []) walk(child as { type: string; children?: unknown[] });
	};
	walk(tree as { type: string; children?: unknown[] });
	return found;
}

describe("normalizeMathDelimiters", () => {
	it("converts inline \\(...\\) and block \\[...\\] delimiters", () => {
		expect(normalizeMathDelimiters("Force is \\(F = m a\\) in N.")).toBe("Force is $$F = m a$$ in N.");
		expect(normalizeMathDelimiters("Formula:\n\\[\nE = mc^2\n\\]")).toBe("Formula:\n$$\nE = mc^2\n$$");
	});

	it("leaves fenced code blocks and inline code untouched", () => {
		const source = "Use `\\(x\\)` or:\n```tex\n\\[y = x\\]\n```\nAnd \\(z = 1\\).";
		expect(normalizeMathDelimiters(source)).toBe("Use `\\(x\\)` or:\n```tex\n\\[y = x\\]\n```\nAnd $$z = 1$$.");
	});
});

describe("currency dollar signs", () => {
	it("does not treat two prices on one line as math", () => {
		expect(mathNodeTypes("It costs $200/mo today, or $0.05 per call.")).toEqual([]);
		expect(mathNodeTypes("Plans: $10 and $20 and $30")).toEqual([]);
	});

	it("still renders \\(...\\) as inline math and $$...$$ as math", () => {
		expect(mathNodeTypes("Force is \\(F = m a\\) in N.")).toEqual(["inlineMath"]);
		expect(mathNodeTypes("Formula:\n\\[\nE = mc^2\n\\]")).toEqual(["math"]);
		expect(mathNodeTypes("Inline $$x^2$$ too.")).toEqual(["inlineMath"]);
	});
});
