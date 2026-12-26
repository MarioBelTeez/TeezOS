/**
 * A panel's own window looks like the main one: its stylesheets, theme
 * variables and later changes to either (a theme picked, a view's styles
 * loaded on demand) are copied over for as long as it is open.
 */

const ATTRIBUTES = ["style", "class", "data-theme"];
/** Rules added by script (Monaco's colour swatches) fire no event; a glance every second is enough. */
const RULES_MS = 1_000;

type Copy = { readonly node: HTMLElement; rules: number };

const isSheet = (node: Node): node is HTMLStyleElement | HTMLLinkElement => node.nodeName === "STYLE" || (node.nodeName === "LINK" && (node as HTMLLinkElement).rel === "stylesheet");

function ruleCount(style: HTMLElement): number {
	return (style as HTMLStyleElement).sheet?.cssRules.length ?? 0;
}

/** The rules as they are now: a style element's text says nothing about rules added by script. */
function cssOf(style: HTMLStyleElement): string {
	return [...(style.sheet?.cssRules ?? [])].map((rule) => rule.cssText).join("\n");
}

/** Resolves once the stylesheets there are now have loaded; the function stops the copying. */
export function mirrorStyles(win: Window): { readonly loaded: Promise<unknown>; readonly stop: () => void } {
	const target = win.document;
	const copies = new Map<Node, Copy>();
	const loading: Promise<void>[] = [];

	const copy = (source: HTMLStyleElement | HTMLLinkElement): Copy => {
		if (source.nodeName === "LINK") {
			const link = target.createElement("link");
			link.rel = "stylesheet";
			loading.push(
				new Promise((resolve) => {
					link.onload = () => resolve();
					link.onerror = () => resolve();
				}),
			);
			// The resolved address: fonts and images in the sheet are relative to it.
			link.href = (source as HTMLLinkElement).href;
			return { node: link, rules: 0 };
		}
		const style = target.createElement("style");
		const text = source.textContent ?? "";
		style.textContent = text.trim() ? text : cssOf(source as HTMLStyleElement);
		return { node: style, rules: ruleCount(source) };
	};

	const sync = (): void => {
		const sheets = [...document.head.childNodes].filter(isSheet);
		for (const [source, { node }] of copies) {
			if (sheets.includes(source as HTMLStyleElement)) continue;
			node.remove();
			copies.delete(source);
		}
		let last: HTMLElement | null = null;
		for (const source of sheets) {
			let entry = copies.get(source);
			if (!entry) {
				entry = copy(source);
				copies.set(source, entry);
				// The same order as the main window's, which decides ties between rules.
				if (last) last.after(entry.node);
				else target.head.append(entry.node);
			}
			last = entry.node;
		}
	};
	const rewrite = (source: Node): void => {
		const entry = copies.get(source);
		if (!entry || source.nodeName !== "STYLE") return;
		entry.node.textContent = source.textContent;
		entry.rules = ruleCount(source as HTMLElement);
	};

	const attributes = (): void => {
		for (const name of ATTRIBUTES) {
			const value = document.documentElement.getAttribute(name);
			if (value === null) target.documentElement.removeAttribute(name);
			else target.documentElement.setAttribute(name, value);
		}
	};

	attributes();
	sync();
	const head = new MutationObserver((records) => {
		sync();
		for (const { target: changed } of records) if (changed !== document.head) rewrite(changed.nodeName === "STYLE" ? changed : (changed.parentNode ?? changed));
	});
	head.observe(document.head, { childList: true, subtree: true, characterData: true });
	const root = new MutationObserver(attributes);
	root.observe(document.documentElement, { attributes: true, attributeFilter: ATTRIBUTES });
	const timer = setInterval(() => {
		for (const [source, entry] of copies) {
			if (source.nodeName !== "STYLE") continue;
			const rules = ruleCount(source as HTMLElement);
			if (rules === entry.rules) continue;
			entry.node.textContent = cssOf(source as HTMLStyleElement);
			entry.rules = rules;
		}
	}, RULES_MS);

	return {
		loaded: Promise.all(loading),
		stop: () => {
			head.disconnect();
			root.disconnect();
			clearInterval(timer);
		},
	};
}
