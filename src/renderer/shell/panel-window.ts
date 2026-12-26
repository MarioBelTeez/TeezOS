import { createContext, useContext } from "react";

/** The window the panel being drawn is in: the main one, or its own. Effects that listen or measure depend on it. */
export const PanelWindow = createContext<Window & typeof globalThis>(window);

export const usePanelWindow = (): Window & typeof globalThis => useContext(PanelWindow);
