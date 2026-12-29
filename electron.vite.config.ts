import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { monacoWindows } from "./scripts/vite-monaco-windows.ts";
import { espeakLanguages } from "./scripts/vite-espeak-languages.ts";

const here = import.meta.dirname;

export default defineConfig({
	main: {
		plugins: [externalizeDepsPlugin()],
		build: {
			rollupOptions: { input: resolve(here, "src/main/index.ts") },
		},
	},
	preload: {
		plugins: [externalizeDepsPlugin()],
		build: {
			rollupOptions: {
				input: { index: resolve(here, "src/preload/index.ts"), startup: resolve(here, "src/preload/startup.ts") },
				// A sandboxed preload must be CommonJS. With "type": "module" in
				// package.json electron-vite would emit index.mjs, which Electron
				// refuses ("Cannot use import statement outside a module") — the
				// bridge then never loads and the window renders nothing at all.
				output: { format: "cjs", entryFileNames: "[name].cjs" },
			},
		},
	},
	renderer: {
		root: resolve(here, "src/renderer"),
		// The dev server also serves the worker, so it patches phonemizer too.
		plugins: [react(), tailwindcss(), monacoWindows(), espeakLanguages(here, { strict: false })],
		build: {
			minify: "esbuild",
			cssMinify: true,
			rollupOptions: { input: { index: resolve(here, "src/renderer/index.html"), startup: resolve(here, "src/renderer/startup.html") } },
		},
		// The Kokoro worker's eSpeak NG learns Italian and French (scripts/vite-espeak-languages.ts).
		worker: { plugins: () => [espeakLanguages(here, { strict: true })] },
		// Served as it is in a dev run, so the patch above sees phonemizer's own code (pre-bundling reprints it).
		optimizeDeps: { exclude: ["phonemizer"] },
	},
});
