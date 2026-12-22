import type { ReactNode, RefObject } from "react";
import type { PastedImage } from "../../../../src/renderer/chat/pasted-images.ts";
import { AGY_EFFORT_OPTIONS, CLAUDE_EFFORT_OPTIONS } from "../../../../src/shared/effort.ts";
import type { Engine } from "../chat-stream.ts";
import { AttachButton, PendingImages, pastedImageFiles } from "./Attachments.tsx";
import { DictationStatus, MicButton } from "./MicButton.tsx";
import { useDictation } from "./useDictation.ts";

/**
 * The composer, docked above the keyboard. The Mic button is hold-to-talk
 * dictation (Whisper on the phone server); the keyboard's own dictation still
 * works too. The engine and effort pickers sit
 * underneath; they set up a new chat and are fixed once a chat has messages
 * (the server keeps a chat's engine for its whole life).
 */

export const DEFAULT_EFFORT: Readonly<Record<Engine, string>> = { agy: "medium", claude: "" };
export const DEFAULT_MODEL: Readonly<Record<Engine, string>> = { agy: "gemini-4-hydrogen", claude: "opus" };
export type PhoneModelOption = { readonly key: string; readonly engine: Engine; readonly model: string; readonly label: string };
export const PHONE_MODELS: readonly PhoneModelOption[] = [
	{ key: "agy:gemini-4-hydrogen", engine: "agy", model: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
	{ key: "agy:gemini-4-argon", engine: "agy", model: "gemini-4-argon", label: "Gemini 4 Argon" },
	{ key: "agy:gemini-3.8-flash", engine: "agy", model: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
	{ key: "agy:claude-opus-5-5", engine: "agy", model: "claude-opus-5-5", label: "Claude Opus 5.5 (Agy)" },
	{ key: "agy:claude-sonnet-5-5", engine: "agy", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (Agy)" },
	{ key: "agy:gpt-oss-120b-medium", engine: "agy", model: "gpt-oss-120b-medium", label: "GPT-OSS 120B (Agy)" },
	{ key: "claude:opus", engine: "claude", model: "opus", label: "Claude Opus 5.5" },
	{ key: "claude:sonnet", engine: "claude", model: "sonnet", label: "Claude Sonnet 5.5" },
];
const MAX_ROWS = 6;

type Props = {
	inputRef: RefObject<HTMLTextAreaElement | null>;
	text: string;
	images?: readonly PastedImage[];
	imageError?: string | null;
	onText: (text: string) => void;
	onAddImages?: (files: FileList | File[]) => void;
	onRemoveImage?: (index: number) => void;
	onSend: () => void;
	onStop: () => void;
	/** Text heard by the Mic button. */
	onDictated: (text: string) => void;
	sending: boolean;
	running: boolean;
	engine: Engine;
	model: string;
	effort: string;
	onModel: (engine: Engine, model: string) => void;
	onEffort: (effort: string) => void;
	locked: boolean;
	claudeBlocked: string | null;
};

export function Composer(props: Props): ReactNode {
	const { text, images = [], imageError, running, sending, engine, model, effort, locked, claudeBlocked } = props;
	const rows = Math.min(MAX_ROWS, Math.max(1, text.split("\n").length));
	const efforts = engine === "claude" ? CLAUDE_EFFORT_OPTIONS : AGY_EFFORT_OPTIONS;
	const canSend = (text.trim() !== "" || images.length > 0) && !sending;
	const selectedKey = `${engine}:${model || DEFAULT_MODEL[engine]}`;
	const dictation = useDictation(props.onDictated);
	return (
		<div className="composer-dock safe-x glass shrink-0 border-t border-border pt-2 pb-2">
			<DictationStatus state={dictation.state} />
			<PendingImages images={images} error={imageError ?? null} {...(props.onRemoveImage ? { onRemove: props.onRemoveImage } : {})} />
			<form
				className="flex items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (canSend) props.onSend();
				}}
			>
				{props.onAddImages ? <AttachButton disabled={sending} onFiles={(files) => props.onAddImages?.(files)} /> : null}
				<textarea
					ref={props.inputRef}
					className="input max-h-48 min-h-11 flex-1 resize-none"
					rows={rows}
					value={text}
					placeholder="Ask TeezOS…"
					enterKeyHint="send"
					autoFocus
					aria-label="Message"
					onChange={(event) => props.onText(event.target.value)}
					onPaste={(event) => {
						const files = pastedImageFiles(event.clipboardData);
						if (files.length > 0 && props.onAddImages) {
							event.preventDefault();
							props.onAddImages(files);
						}
					}}
				/>
				<MicButton state={dictation.state} disabled={sending} onPress={() => void dictation.press()} onRelease={dictation.release} />
				{running ? (
					<button type="button" onClick={props.onStop} className="h-11 min-w-16 border border-red px-3 font-display text-[20px] tracking-wider text-red-hot active:bg-red/20">
						Stop
					</button>
				) : null}
				<button type="submit" disabled={!canSend} className="btn-hot h-11 min-w-16 px-3 font-display text-[20px] tracking-wider">
					{sending ? "…" : "Send"}
				</button>
			</form>
			<div className="mt-2 flex items-center gap-2">
				<select
					aria-label="Model"
					className="input w-auto! py-1.5! text-[16px]!"
					value={selectedKey}
					disabled={locked}
					onChange={(event) => {
						const chosen = PHONE_MODELS.find((option) => option.key === event.target.value);
						if (chosen) props.onModel(chosen.engine, chosen.model);
					}}
				>
					{PHONE_MODELS.map((option) => (
						<option key={option.key} value={option.key} disabled={option.engine === "claude" && claudeBlocked !== null}>
							{option.label}
							{option.engine === "claude" && claudeBlocked ? " (needs a token)" : ""}
						</option>
					))}
				</select>
				<select aria-label="Effort" className="input w-auto! py-1.5! text-[16px]!" value={effort} disabled={locked} onChange={(event) => props.onEffort(event.target.value)}>
					{efforts.map((option) => (
						<option key={option.id} value={option.id}>
							{option.label}
						</option>
					))}
				</select>
				{locked ? <span className="truncate text-[14px] text-muted">New chat to change</span> : null}
			</div>
			{claudeBlocked ? <p className="mt-1 text-[14px] text-amber">{claudeBlocked}</p> : null}
		</div>
	);
}
