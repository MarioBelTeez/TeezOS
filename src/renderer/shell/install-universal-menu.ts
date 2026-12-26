import { useUi } from "../state/ui.ts";
import { browserEnabled, openInBrowser } from "../browser/open.ts";
import { areaOf, navigate } from "./side-nav.ts";
import { fileRefUrl } from "../../shared/file-ref.ts";
import { activeWindow, clipboardHere, eachWindow, elementOf } from "./windows.ts";
import { panelOfWindow } from "./popouts.ts";
import { safeLink, universalItems, type MenuTarget } from "./universal-menu.ts";

/**
 * A right-click anywhere without a menu of its own opens the universal menu
 * (universal-menu.ts). Panels with their own menu call preventDefault, which
 * this listener — on the window, so it runs after theirs — respects. Monaco
 * and the terminal draw their own. A panel's own window has it too.
 */

type TextField = HTMLInputElement | HTMLTextAreaElement;
const TEXT_INPUT = /^(text|search|url|tel|email|password|number|)$/;
const OWN_MENU = ".monaco-editor, .xterm";

function textFieldOf(element: Element): TextField | null {
	const field = element.closest<TextField>("input, textarea");
	if (!field) return null;
	return field.tagName === "TEXTAREA" || TEXT_INPUT.test(field.type) ? field : null;
}

function editableHostOf(element: Element): HTMLElement | null {
	const host = element.closest<HTMLElement>("[contenteditable]");
	return host?.isContentEditable ? host : null;
}

function fieldSelection(field: TextField): string {
	// Passwords are never copied out.
	if (field.type === "password") return "";
	// email and number fields report no selectionStart; the page selection still has it.
	if (field.selectionStart === null || field.selectionEnd === null) return field.ownerDocument.getSelection()?.toString() ?? "";
	return field.value.slice(field.selectionStart, field.selectionEnd);
}

/** The file named under the pointer: a tool call's file, a file link, or a path in inline code. */
function fileOf(element: Element): string | null {
	const root = element.closest("[data-file-root]")?.getAttribute("data-file-root") ?? null;
	const tool = element.closest("[data-file-ref]")?.getAttribute("data-file-ref");
	if (tool) return fileRefUrl(tool, root, { code: false });
	const href = element.closest("a[href]")?.getAttribute("href");
	if (href) return fileRefUrl(href, root);
	const code = element.closest("code");
	return code && !code.closest("pre") ? fileRefUrl(code.textContent ?? "", root, { code: true }) : null;
}

export function installUniversalMenu(): () => void {
	const onContextMenu = (event: MouseEvent): void => {
		if (event.defaultPrevented) return;
		const element = elementOf(event.target);
		if (!element || element.closest(OWN_MENU)) return;
		event.preventDefault();

		const field = textFieldOf(element);
		const host = field ? null : editableHostOf(element);
		const page = element.ownerDocument;
		const pageSelection = page.getSelection()?.toString() ?? "";
		const target: MenuTarget = {
			editable: field !== null || host !== null,
			readOnly: field ? field.readOnly || field.disabled : false,
			selection: field ? fieldSelection(field) : pageSelection,
			hasText: field ? field.value.length > 0 : (host?.textContent ?? "").length > 0,
			link: safeLink(element.closest("a[href]")?.getAttribute("href")),
			file: fileOf(element),
		};
		const focusField = (): void => (field ?? host)?.focus();
		const area = areaOf(element);

		useUi.getState().openMenu(
			event.clientX,
			event.clientY,
			universalItems(target, {
				// execCommand edits through the field's own undo stack and fires the
				// input event React listens for, so state follows the change.
				undo: () => {
					focusField();
					page.execCommand("undo");
				},
				redo: () => {
					focusField();
					page.execCommand("redo");
				},
				// Deleted only once it is on the clipboard: a failed copy loses nothing.
				cut: () => {
					void clipboardHere().writeText(target.selection).then(() => {
						focusField();
						page.execCommand("delete");
					});
				},
				copy: (text) => void clipboardHere().writeText(text),
				paste: () => {
					focusField();
					window.teez.edit.paste(panelOfWindow(activeWindow()) ?? undefined);
				},
				selectAll: () => {
					focusField();
					if (field) field.select();
					else page.execCommand("selectAll");
				},
				openLink: (url) => (browserEnabled() ? openInBrowser(url) : window.open(url, "_blank")),
				// "popup" makes it a new window, which the main process sends to the system browser.
				openLinkOutside: (url) => window.open(url, "_blank", "popup"),
				// A "popup" file URL is shown in its folder by the main process, not opened.
				reveal: (url) => window.open(url, "_blank", "popup"),
				back: () => navigate("back", area),
				forward: () => navigate("forward", area),
				palette: () => useUi.getState().openPalette("commands"),
				settings: () => useUi.getState().setView("settings"),
			}),
		);
	};
	return eachWindow((win) => {
		win.addEventListener("contextmenu", onContextMenu);
		return () => win.removeEventListener("contextmenu", onContextMenu);
	});
}
