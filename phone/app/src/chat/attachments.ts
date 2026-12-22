import { useCallback, useState } from "react";
import { IMAGE_TYPES, prepareImage, type PastedImage } from "../../../../src/renderer/chat/pasted-images.ts";
import { MAX_IMAGES, splitDataUrl, type ChatImage } from "../../../../src/shared/images.ts";

/**
 * Pictures attached in a composer, shared by the phone's own chats and the PC
 * tab: the same types and count as the PC composer (src/shared/images.ts),
 * each shrunk by the PC's own code (prepareImage) to what Claude would scale
 * it to anyway, with a small copy kept for the screen.
 */

export const IMAGE_ACCEPT = [...IMAGE_TYPES].join(",");

/** Which of the picked files to prepare, given how many are already attached; an error when some or all are refused. */
export function pickImages<T extends { readonly type: string }>(files: readonly T[], attached: number): { take: T[]; error: string | null } {
	const usable = files.filter((file) => IMAGE_TYPES.has(file.type));
	if (usable.length === 0) return { take: [], error: "Only PNG, JPEG, GIF, or WebP images are supported." };
	const room = MAX_IMAGES - attached;
	if (room <= 0) return { take: [], error: `At most ${MAX_IMAGES} images per message.` };
	const take = usable.slice(0, room);
	if (take.length < usable.length) return { take, error: `At most ${MAX_IMAGES} images per message: the rest were left out.` };
	if (usable.length < files.length) return { take, error: "Only PNG, JPEG, GIF, or WebP images are supported: the rest were left out." };
	return { take, error: null };
}

/** The images as the servers take them: `{ mediaType, data }` without the data: prefix. */
export function imagePayload(images: readonly PastedImage[]): ChatImage[] {
	return images.map((image) => splitDataUrl(image.url) as ChatImage);
}

/** A PC-tab message: text, plus the images and their thumbnails only when there are any (an old server never sees the fields). */
export function pcMessageBody(text: string, images: readonly PastedImage[]): { text: string; images?: ChatImage[]; thumbs?: string[] } {
	if (images.length === 0) return { text };
	return { text, images: imagePayload(images), thumbs: images.map((image) => image.thumb) };
}

export function useImageAttachments() {
	const [images, setImages] = useState<PastedImage[]>([]);
	const [error, setError] = useState<string | null>(null);

	const add = useCallback(
		async (files: FileList | File[]): Promise<void> => {
			const { take, error: refused } = pickImages(Array.from(files), images.length);
			setError(refused);
			const ready: PastedImage[] = [];
			for (const file of take) {
				try {
					ready.push(await prepareImage(file));
				} catch {
					setError("Image is too large or could not be read.");
				}
			}
			if (ready.length > 0) setImages((current) => [...current, ...ready].slice(0, MAX_IMAGES));
		},
		[images.length],
	);

	const remove = useCallback((index: number): void => {
		setError(null);
		setImages((current) => current.filter((_, i) => i !== index));
	}, []);

	const clear = useCallback((): void => {
		setImages([]);
		setError(null);
	}, []);

	return { images, error, setError, add, remove, clear };
}
