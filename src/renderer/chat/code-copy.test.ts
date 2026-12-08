import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { MarkdownText } from "./Cards.tsx";

const html = (text: string): string => renderToStaticMarkup(createElement(MarkdownText, { text }));

describe("code boxes in a reply", () => {
	test("each box gets its own Copy button, outside the scrolling area", () => {
		const out = html("```\none\n```\n\n```ts\ntwo\n```");
		expect(out.match(/aria-label="Copy code"/g)).toHaveLength(2);
		expect(out).not.toMatch(/<pre>(?:(?!<\/pre>).)*<button/s);
	});

	test("inline code gets none", () => {
		expect(html("run `npm test` now")).not.toContain("Copy code");
	});
});
