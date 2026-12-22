import { useRef, type ReactNode } from "react";
import type { PastedImage } from "../../../../src/renderer/chat/pasted-images.ts";
import { IMAGE_ACCEPT } from "./attachments.ts";

/** The composer's picture pieces, shared by the phone's own chats and the PC tab. */

/** `blocked`: why pictures cannot go to this chat; a tap then says so (through `onBlocked`) instead of opening the picker. */
export function AttachButton({ onFiles, disabled, blocked, onBlocked }: { onFiles: (files: FileList) => void; disabled?: boolean; blocked?: string | null; onBlocked?: (why: string) => void }): ReactNode {
	const fileInput = useRef<HTMLInputElement>(null);
	return (
		<>
			<input
				ref={fileInput}
				type="file"
				accept={IMAGE_ACCEPT}
				multiple
				className="hidden"
				onChange={(event) => {
					if (event.target.files?.length) onFiles(event.target.files);
					event.target.value = "";
				}}
			/>
			<button
				type="button"
				aria-label="Attach image"
				disabled={disabled}
				onClick={() => (blocked ? onBlocked?.(blocked) : fileInput.current?.click())}
				className="flex h-11 w-11 shrink-0 items-center justify-center border border-border bg-surface text-[22px] text-text active:bg-surface-2 disabled:opacity-50"
			>
				+
			</button>
		</>
	);
}

export function PendingImages({ images, error, onRemove }: { images: readonly PastedImage[]; error?: string | null; onRemove?: (index: number) => void }): ReactNode {
	return (
		<>
			{images.length > 0 ? (
				<div className="mb-2 flex flex-wrap gap-2">
					{images.map((img, index) => (
						<div key={index} className="relative">
							<img src={img.thumb} alt={`Pending image ${index + 1}`} className="h-14 w-14 rounded-lg border border-border object-cover" />
							{onRemove ? (
								<button
									type="button"
									aria-label={`Remove image ${index + 1}`}
									onClick={() => onRemove(index)}
									className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-bg text-[12px] text-text active:bg-surface-2"
								>
									×
								</button>
							) : null}
						</div>
					))}
				</div>
			) : null}
			{error ? <p className="mb-1.5 text-[13px] text-[#ff8da0]">{error}</p> : null}
		</>
	);
}

/** Images pasted into a text box (iOS pastes screenshots as files). */
export function pastedImageFiles(data: DataTransfer | null): File[] {
	return Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"));
}
