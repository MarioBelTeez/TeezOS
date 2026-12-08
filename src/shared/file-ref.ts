import { isLocalFileUrl } from "./safe-url.ts";

/**
 * The file:/// URL for a file mentioned on screen (a link, a path in inline
 * code, a tool call's file), or null when the text is not a local file.
 * Network paths are always refused: opening one hands Windows' login hash to
 * the server (see safe-url.ts).
 */
export function fileRefUrl(text: string, root: string | null, options: { readonly code?: boolean } = {}): string | null {
	const value = text.trim();
	if (!value || value.length > 1024 || /[\r\n]/.test(value)) return null;
	if (/^file:/i.test(value)) return isLocalFileUrl(value) ? value.replace(/[?#].*$/, "") : null;

	// A link's href is URL-encoded; inline code and a Windows path are as written.
	const literal = options.code || /^[a-z]:\\/i.test(value);
	let path = literal ? value : decoded(value.replace(/#.*$/, ""));
	path = path.replace(/\\/g, "/").replace(/(:\d+){1,2}$/, "");
	if (!path || /["<>|*?]/.test(path)) return null;

	const absolute = /^[a-z]:\//i.test(path);
	if (!absolute) {
		// A scheme (https:, mailto:), an anchor, or a rooted/network path.
		if (/^[a-z][a-z0-9+.-]*:/i.test(path) || /^[#/]/.test(path) || !root) return null;
		// Inline code is mostly not a path: ask for a folder, and an extension or trailing slash.
		if (options.code && !(path.includes("/") && /(\.[a-z0-9]{1,8}|\/)$/i.test(path))) return null;
		const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
		if (!/^[a-z]:/i.test(base)) return null;
		path = `${base}/${path.replace(/^(\.\/)+/, "")}`;
	}
	return `file:///${path.slice(0, 2)}${path.slice(2).split("/").map(encodeURIComponent).join("/")}`;
}

function decoded(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}
