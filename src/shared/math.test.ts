import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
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

function renderHtml(text: string): string {
	return renderToStaticMarkup(
		createElement(Markdown, {
			remarkPlugins: [remarkGfm, [remarkMath, REMARK_MATH_OPTIONS]],
			rehypePlugins: [[rehypeKatex, { strict: false }]],
			children: normalizeMathDelimiters(text),
		}),
	);
}

describe("normalizeMathDelimiters", () => {
	it("converts inline \\(...\\) and block \\[...\\] delimiters", () => {
		expect(normalizeMathDelimiters("Force is \\(F = m a\\) in N.")).toBe("Force is $$F = m a$$ in N.");
		expect(normalizeMathDelimiters("Formula:\n\\[\nE = mc^2\n\\]")).toBe("Formula:\n$$\nE = mc^2\n$$");
		expect(mathNodeTypes("Formula:\n\\[E = mc^2\\]\nNext")).toEqual(["math"]);
	});

	it("leaves fenced code blocks, streaming fences, and multi-backtick inline code untouched", () => {
		const source = "Use `\\(x\\)` or `` `$a$ + $b$` `` or:\n```tex\n\\[y = x\\]\n$u_n$\n```\nAnd \\(z = 1\\).";
		expect(normalizeMathDelimiters(source)).toBe(
			"Use `\\(x\\)` or `` `$a$ + $b$` `` or:\n```tex\n\\[y = x\\]\n$u_n$\n```\nAnd $$z = 1$$.",
		);

		const streaming = "Before $x^2$:\n```python\na = '$u$' + '$v$'";
		expect(normalizeMathDelimiters(streaming)).toBe("Before $$x^2$$:\n```python\na = '$u$' + '$v$'");
	});

	it("promotes standalone single-line $$...$$ into display math (LF and CRLF)", () => {
		expect(mathNodeTypes("Alors :\n$$u_{n+1} = 3u_n - 2$$\nDonc vrai.")).toEqual(["math"]);
		expect(mathNodeTypes("Alors :\r\n$$u_{n+1} = 3u_n - 2$$\r\nDonc vrai.")).toEqual(["math"]);
		expect(mathNodeTypes("> $$E = mc^2$$")).toEqual(["math"]);
		expect(mathNodeTypes("$$a$$ and $$b$$")).toEqual(["inlineMath", "inlineMath"]);
	});
});

describe("single-dollar inline math vs currency and shell variables", () => {
	it("does not treat prices, currency ranges, or prose mentions of $ as math", () => {
		expect(mathNodeTypes("It costs $200/mo today, or $0.05 per call.")).toEqual([]);
		expect(mathNodeTypes("Plans: $10 and $20 and $30")).toEqual([]);
		expect(mathNodeTypes("Range: $10-$20 or ($10) and ($20) or US$10 and CA$20.")).toEqual([]);
		expect(mathNodeTypes("Price went from $50 in the US to 50$ in Canada.")).toEqual([]);
		expect(mathNodeTypes('Costs $100 (using the "$" symbol).')).toEqual([]);
		expect(mathNodeTypes("Escaped \\$50 and \\$60 stay literal.")).toEqual([]);
	});

	it("does not treat shell or PowerShell variables as math", () => {
		expect(mathNodeTypes("Check $HOME and $USER or $HOME/$USER.")).toEqual([]);
		expect(mathNodeTypes("Vars ($FOO) and ($BAR) or $env:A;$env:B.")).toEqual([]);
	});

	it("renders genuine single-dollar inline math including complex LaTeX", () => {
		const chatReply = [
			"Computes $u_n$ and $\\sum_{k=p}^n u_k$ without off-by-one errors on $n - p + 1$.",
			"Decision table + exact $n^p$, $A_n^p$, $n!$, $\\binom{n}{p}$.",
			"**3 points $A, B, C$** $\\to$ $\\overrightarrow{AB}$, $\\overrightarrow{AC}$, eq $ax + by + cz + d = 0$ of $(ABC)$ ($s, s'$).",
			"2 Lines $\\to$ parallel, secant ($t, s$ + point $M$), bounds $10^{-2}$ and $10^{-3}$.",
		].join("\n");

		const html = renderHtml(chatReply);
		const withoutCode = html.replace(/<code[\s\S]*?<\/code>/g, "");
		expect(withoutCode).not.toContain("$");
		expect(html).not.toContain("katex-error");
		expect((html.match(/class="katex"/g) ?? []).length).toBe(19);
	});

	it("handles mixed currency and single-dollar math on the same line", () => {
		expect(mathNodeTypes("If the price is $50, then $50 \\times n$ is the total.")).toEqual(["inlineMath"]);
		expect(mathNodeTypes("For $n = 5$, the price is $50.")).toEqual(["inlineMath"]);
	});

	it("supports ordinal suffixes after inline math ($n$th, $n$ème)", () => {
		expect(mathNodeTypes("Compute the $n$th term and la $n$ème ligne.")).toEqual(["inlineMath", "inlineMath"]);
	});

	it("renders pipes inside inline math in GFM tables without splitting cells", () => {
		const table = "| Critère | Formule |\n| --- | --- |\n| Cardinal | $|E| = n$ |\n| Norme | $\\|\\vec{u}\\| = 1$ |";
		const html = renderHtml(table);
		expect(html).not.toContain("$");
		expect(html).not.toContain("katex-error");
		expect((html.match(/class="katex"/g) ?? []).length).toBe(2);
	});

	it("still renders \\(...\\) as inline math and $$...$$ as math", () => {
		expect(mathNodeTypes("Force is \\(F = m a\\) in N.")).toEqual(["inlineMath"]);
		expect(mathNodeTypes("Formula:\n\\[\nE = mc^2\n\\]")).toEqual(["math"]);
		expect(mathNodeTypes("Inline $$x^2$$ too.")).toEqual(["inlineMath"]);
	});
});
