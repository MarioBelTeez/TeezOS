import { appModifier, fileManagerName, shortcutText, trashName, type KeyInput } from "../shared/platform.ts";

/** The system the app runs on, for the interface. Without the bridge (tests) it counts as Windows. */
export const platform: string = typeof window === "undefined" ? "win32" : (window.teez?.platform ?? "win32");

export const isMac = platform === "darwin";
export const isWindows = platform === "win32";

/** Whether the app's shortcut key is down: Control, or Command on a Mac. */
export const appKey = (event: KeyInput): boolean => appModifier(event, platform);

/** Writes the shortcuts in a text the way this system does ("Ctrl+K" is "⌘K" on a Mac). */
export const shortcuts = (text: string): string => shortcutText(text, platform);

export const fileManager = fileManagerName(platform);
export const trash = trashName(platform);
