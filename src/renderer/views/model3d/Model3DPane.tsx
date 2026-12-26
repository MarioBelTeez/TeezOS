import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Download, Grid, Maximize, MessageSquare, Paperclip, PenTool, RefreshCw, RotateCw, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import type { Group } from "three";
import { useUi } from "../../state/ui.ts";
import { revealPanel } from "../../shell/dock-actions.ts";
import { THEME_EVENT } from "../../theme.ts";
import { buildScene } from "./build-scene.ts";
import { disposeObject, loadModelFile, modelStats } from "./load-model.ts";
import { ModelError, modelFormatForPath } from "./model-files.ts";
import { parseScene } from "./scene-format.ts";
import { ModelViewer, type ViewerColors } from "./viewer.ts";

/** The Canvas viewer for 3D. In its own chunk with three.js: CanvasView loads it with the first model. */

type Props = {
	readonly kind: "scene3d" | "model";
	readonly title: string;
	/** The JSON of a scene3d. */
	readonly content: string;
	/** The bytes of a model file. */
	readonly bytes: Uint8Array | undefined;
	/** Codex takes no pictures. */
	readonly codexChat: boolean;
};

type Status =
	| { readonly phase: "loading" }
	| { readonly phase: "ready"; readonly info: string; readonly notice: string | null }
	| { readonly phase: "failed"; readonly messages: readonly string[] };

const LOADING: Status = { phase: "loading" };
const NO_WEBGL = "3D needs WebGL, and this PC does not offer it right now. Update the graphics driver, then try again.";
const LOST = "The graphics driver restarted, so the 3D picture is gone. Your model is fine.";

const REDUCED = "(prefers-reduced-motion: reduce)";

function themeColors(): ViewerColors {
	const style = getComputedStyle(document.documentElement);
	return {
		background: style.getPropertyValue("--color-surface-2").trim() || "#161015",
		grid: style.getPropertyValue("--color-border").trim() || "#2a1f24",
	};
}

/** "Table lamp" → "Table lamp.glb"; nothing Windows refuses in a file name. */
function fileName(name: string, extension: string): string {
	const base = name
		.replace(/\.(glb|gltf|stl|obj|scene3d\.json)$/i, "")
		.replace(/[<>:"/\\|?*#\s]+/g, " ")
		.replace(/^[. ]+|[. ]+$/g, "");
	return `${base || "model"}.${extension}`;
}

function save(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	// The download reads the blob after the click returns.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function Model3DPane({ kind, title, content, bytes, codexChat }: Props): React.JSX.Element {
	const host = useRef<HTMLDivElement>(null);
	const [viewer, setViewer] = useState<ModelViewer | null>(null);
	/** Counts up to make the viewer again after the driver dropped it. */
	const [attempt, setAttempt] = useState(0);
	const [broken, setBroken] = useState<string | null>(null);
	const [status, setStatus] = useState<Status>(LOADING);
	const [wireframe, setWireframe] = useState(false);
	const [grid, setGrid] = useState(true);
	const [turning, setTurning] = useState(() => !window.matchMedia(REDUCED).matches);

	const scene = useMemo(() => (kind === "scene3d" ? parseScene(content) : null), [kind, content]);
	const name = scene?.ok && scene.scene.name ? scene.scene.name : title;

	useEffect(() => {
		if (!host.current) return;
		let made: ModelViewer;
		try {
			made = new ModelViewer(host.current, {
				onLost: () => {
					// Nothing can be drawn with it any more. "Try again" makes a new one, which opens whatever is current by then.
					setBroken(LOST);
					setViewer(null);
					made.dispose();
				},
				onGrab: () => setTurning(false),
			});
		} catch {
			setBroken(NO_WEBGL);
			return;
		}
		made.setColors(themeColors());
		setBroken(null);
		setViewer(made);
		const onTheme = (): void => made.setColors(themeColors());
		window.addEventListener(THEME_EVENT, onTheme);
		return () => {
			window.removeEventListener(THEME_EVENT, onTheme);
			setViewer(null);
			made.dispose();
		};
	}, [attempt]);

	useEffect(() => {
		// The model before this one goes first, so two are never held at once and none stays behind a message.
		viewer?.clear();
		const fail = (error: unknown): void => setStatus({ phase: "failed", messages: [error instanceof ModelError ? error.message : "Could not open this model."] });
		/** Hands the model to the viewer, or frees it. */
		const show = (into: ModelViewer, root: Group, info: string, notice: string | null): void => {
			try {
				into.setModel(root, `3D model: ${name}`);
				setStatus({ phase: "ready", info: `${info} · ${modelStats(root).triangles.toLocaleString("en")} triangles`, notice });
			} catch (error) {
				disposeObject(root);
				fail(error);
			}
		};
		if (scene) {
			if (!scene.ok) {
				setStatus({ phase: "failed", messages: scene.errors });
				return;
			}
			setStatus(LOADING);
			if (!viewer) return;
			const { partCount } = scene.scene;
			try {
				show(viewer, buildScene(scene.scene), `${partCount} ${partCount === 1 ? "part" : "parts"}`, null);
			} catch (error) {
				fail(error);
			}
			return;
		}
		const format = modelFormatForPath(title);
		if (!bytes || !format) {
			setStatus({ phase: "failed", messages: ["This file is damaged or is not a 3D model."] });
			return;
		}
		setStatus(LOADING);
		if (!viewer) return;
		let current = true;
		// A moment later: a big file takes a second to read, and "Opening the model…" has to be on screen by then.
		const timer = setTimeout(() => {
			loadModelFile(bytes, format).then(
				({ root, notice }) => {
					if (current) show(viewer, root, format.toUpperCase(), notice);
					else disposeObject(root);
				},
				(error: unknown) => {
					if (current) fail(error);
				},
			);
		}, 30);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [viewer, scene, bytes, title, name]);

	const ready = viewer !== null && !broken && status.phase === "ready";

	useEffect(() => viewer?.setWireframe(wireframe), [viewer, wireframe]);
	useEffect(() => viewer?.setGrid(grid), [viewer, grid]);
	useEffect(() => viewer?.setTurning(turning && ready), [viewer, turning, ready]);
	useEffect(() => {
		const query = window.matchMedia(REDUCED);
		const onChange = (): void => {
			if (query.matches) setTurning(false);
		};
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);

	const saveAs = async (extension: "glb" | "stl"): Promise<void> => {
		if (!viewer) return;
		try {
			save(extension === "glb" ? await viewer.toGlb() : viewer.toStl(), fileName(name, extension));
		} catch {
			useUi.getState().toast(`Could not save this model as .${extension}.`, "error");
		}
	};

	const attach = (): void => {
		if (!viewer) return;
		if (codexChat) {
			useUi.getState().toast("Codex takes text only — switch your chat to Claude or Antigravity.", "error");
			return;
		}
		useUi.getState().insertImageIntoComposer(viewer.picture());
		revealPanel("chat");
		useUi.getState().toast("Picture attached to Chat composer.", "success");
	};

	const askForFix = (messages: readonly string[]): void => {
		const list = messages.map((m) => `- ${m}`).join("\n");
		useUi.getState().insertIntoComposer(`The scene3d block did not open in Canvas:\n${list}\nPlease fix it and send the whole block again.`);
		revealPanel("chat");
	};

	return (
		<div className="flex h-full min-h-0 flex-col">
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border bg-surface px-3 py-1">
				<div className="flex min-w-0 items-baseline gap-3 font-mono text-[10px] uppercase tracking-wider text-muted">
					<span className="truncate text-text" title={name}>
						{name}
					</span>
					{ready ? <span className="shrink-0">{status.info}</span> : null}
				</div>
				<div className="flex flex-wrap items-center gap-0.5" role="group" aria-label="3D view">
					<Tool icon={ZoomOut} label="Zoom out" disabled={!ready} onClick={() => viewer?.zoom(false)} />
					<Tool icon={ZoomIn} label="Zoom in" disabled={!ready} onClick={() => viewer?.zoom(true)} />
					<Tool icon={Maximize} label="Reset view" disabled={!ready} onClick={() => viewer?.fit()} />
					<span className="mx-1 h-4 w-px bg-border" />
					<Tool icon={Box} label="Wireframe" pressed={wireframe} disabled={!ready} onClick={() => setWireframe((on) => !on)} />
					<Tool icon={Grid} label="Grid" pressed={grid} disabled={!ready} onClick={() => setGrid((on) => !on)} />
					<Tool icon={RotateCw} label="Turn slowly" pressed={turning} disabled={!ready} onClick={() => setTurning((on) => !on)} />
					<span className="mx-1 h-4 w-px bg-border" />
					<Action icon={Download} label=".glb" title="Save as .glb, with colours" disabled={!ready} onClick={() => void saveAs("glb")} />
					<Action icon={Download} label=".stl" title="Save as .stl, for 3D printing (no colours)" disabled={!ready} onClick={() => void saveAs("stl")} />
					<Action icon={PenTool} label="Annotate" title="Draw on a picture of this view" disabled={!ready} onClick={() => viewer && useUi.getState().annotateInSketchpad(viewer.picture().url)} />
					<Action icon={Paperclip} label="Attach" title="Attach a picture of this view to your chat message" disabled={!ready} onClick={attach} />
				</div>
			</div>

			{ready && status.notice ? <p className="shrink-0 border-b border-border bg-surface px-3 py-1.5 font-mono text-[11px] text-muted">{status.notice}</p> : null}

			<div className="relative min-h-0 flex-1 bg-surface-2">
				{/* Kept while a message is shown over it, so the next model does not need a new graphics context. */}
				<div ref={host} className={`absolute inset-0 ${ready ? "" : "invisible"}`} />
				{status.phase === "failed" ? (
					<Message lines={status.messages}>
						{kind === "scene3d" ? <Action icon={MessageSquare} label="Ask chat to fix it" title="Put these messages in your chat message" onClick={() => askForFix(status.messages)} /> : null}
					</Message>
				) : broken ? (
					<Message lines={[broken]}>
						<Action icon={RefreshCw} label="Try again" title="Open the 3D view again" onClick={() => setAttempt((n) => n + 1)} />
					</Message>
				) : status.phase === "loading" ? (
					<p role="status" className="absolute inset-0 flex items-center justify-center font-mono text-xs text-muted">
						Opening the model…
					</p>
				) : null}
			</div>
		</div>
	);
}

type ButtonProps = { readonly icon: LucideIcon; readonly label: string; readonly disabled?: boolean; readonly onClick: () => void };

function Tool({ icon: Icon, label, pressed, disabled = false, onClick }: ButtonProps & { readonly pressed?: boolean }): React.JSX.Element {
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			{...(pressed === undefined ? {} : { "aria-pressed": pressed })}
			disabled={disabled}
			onClick={onClick}
			className={`p-1 disabled:opacity-30 ${pressed ? "text-red-hot" : "text-muted hover:text-text"}`}
		>
			<Icon size={14} />
		</button>
	);
}

function Action({ icon: Icon, label, title, disabled = false, onClick }: ButtonProps & { readonly title: string }): React.JSX.Element {
	return (
		<button
			type="button"
			title={title}
			disabled={disabled}
			onClick={onClick}
			className="ml-0.5 flex items-center gap-1 border border-border bg-bg px-1.5 py-1 font-condensed text-[11px] font-bold uppercase tracking-wider text-text hover:border-red disabled:opacity-30"
		>
			<Icon size={11} />
			{label}
		</button>
	);
}

function Message({ lines, children }: { readonly lines: readonly string[]; readonly children?: React.ReactNode }): React.JSX.Element {
	return (
		<div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-auto p-6 text-center">
			<p className="font-display text-2xl tracking-wider text-muted">CANNOT SHOW THIS MODEL</p>
			<ul className="max-w-xl space-y-1 font-mono text-xs text-text">
				{lines.map((line, i) => (
					<li key={i} className="break-words">
						{line}
					</li>
				))}
			</ul>
			{children}
		</div>
	);
}
