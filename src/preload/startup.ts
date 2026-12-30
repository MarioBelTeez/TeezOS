import { contextBridge, ipcRenderer } from "electron";

/** All the full-screen startup page can say to the app, and hear from it (src/main/startup/window.ts). */
const bridge = {
	playing: (): void => ipcRenderer.send("startup:playing"),
	done: (result: { readonly skipped: boolean; readonly frames: readonly number[] }): void => ipcRenderer.send("startup:done", result),
	problem: (message: string): void => ipcRenderer.send("startup:problem", message),
	/** Skipped, but the app is still loading. */
	onHold: (handler: () => void): void => void ipcRenderer.on("startup:hold", () => handler()),
	/** The window fades out over this many milliseconds. */
	onLeave: (handler: (milliseconds: number) => void): void => void ipcRenderer.on("startup:leave", (_event, milliseconds: number) => handler(milliseconds)),
};

export type StartupBridge = typeof bridge;

contextBridge.exposeInMainWorld("teezStartup", bridge);
