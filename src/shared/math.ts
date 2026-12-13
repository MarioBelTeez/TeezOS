/**
 * Options for `remark-math`. A single `$` is NOT math, so currency like `$200/mo ... $0.05`
 * keeps its dollar signs and spaces; math needs `$$...$$` (or `\(...\)` / `\[...\]`,
 * which `normalizeMathDelimiters` turns into `$$...$$`).
 */
export const REMARK_MATH_OPTIONS = { singleDollarTextMath: false } as const;

/**
 * Normalizes LaTeX delimiters `\[ ... \]` and `\( ... \)` into `$$ ... $$`
 * so `remark-math` renders them, while leaving fenced and inline code blocks untouched.
 * Inline math also uses `$$...$$`: single `$` is not math (see REMARK_MATH_OPTIONS).
 */
export function normalizeMathDelimiters(text: string): string {
	if (!text.includes("\\(") && !text.includes("\\[")) return text;

	// Split by fenced code blocks (```...```) or inline code (`...`) to avoid mutating code.
	const parts = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
	return parts
		.map((part, index) => {
			if (index % 2 === 1) return part;
			return part
				.replace(/\\\[([\s\S]*?)\\\]/g, (_match, inner: string) => `$$${inner}$$`)
				.replace(/\\\(([\s\S]*?)\\\)/g, (_match, inner: string) => `$$${inner.trim()}$$`);
		})
		.join("");
}
