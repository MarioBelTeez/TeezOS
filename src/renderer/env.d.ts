/// <reference types="vite/client" />

/**
 * `import "./index.css"` is a side-effect import with no runtime export, so
 * TypeScript wants a declaration for it (TS2882). Vite's own client types
 * cover the asset imports; this keeps the bare stylesheet import legal too.
 */
declare module "*.css";

/** Monaco ships no types for its internals; this is how VS Code numbers another window. */
declare module "monaco-editor/base/browser/window.js" {
	export function ensureCodeWindow(win: Window, id: number): void;
}

declare module "*.png" {
	const src: string;
	export default src;
}

/** Put back by scripts/vite-monaco-windows.ts; missing in a dev run. */
declare module "monaco-editor/base/browser/dom.js" {
	export const registerWindow: ((win: Window) => { dispose: () => void }) | undefined;
}
