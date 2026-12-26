import { createRoot } from "react-dom/client";
import { DemoBar } from "./DemoBar.tsx";

/** Puts the demo's controls over the running dev build, once. App.tsx calls it from its `import.meta.env.DEV` block. */
export function openAgentsDemo(): void {
	const id = "agents-demo";
	if (document.getElementById(id)) return;
	const host = document.createElement("div");
	host.id = id;
	document.body.append(host);
	createRoot(host).render(<DemoBar floating />);
}
