import { validateImages, validateThumbs, type ChatImage } from "../../shared/images.ts";
import { MIRROR_CODEX_NO_IMAGES, type MirrorAgent, type MirrorCommand } from "../../shared/mirror.ts";

/**
 * A message sent from the phone's PC tab, made ready for the chat it goes to.
 *
 * The images were checked by the phone server and again when the command was
 * parsed; they are checked here once more with the PC composer's own rule
 * (`validateImages`), so this is the one place that decides what an agent is
 * given. Codex takes text only, so a picture for a Codex chat is refused with
 * a notice the phone sees, rather than dropped.
 */

export type RemoteSend =
	| {
			readonly ok: true;
			/** For the agent. */
			readonly text: string;
			readonly images: readonly ChatImage[];
			/** What the chat shows on the PC and the phone: the phone's thumbnails, or the images themselves when it sent none. */
			readonly shown: readonly string[];
	  }
	| { readonly ok: false; readonly notice: string };

export const REMOTE_BAD_IMAGES = "A picture from the phone was refused: images must be PNG, JPEG, GIF or WebP, at most 5 and under 5 MB each.";

export function planRemoteSend(command: Extract<MirrorCommand, { type: "send" }>, agent: MirrorAgent | undefined): RemoteSend {
	const images = validateImages(command.images);
	if (images === null) return { ok: false, notice: REMOTE_BAD_IMAGES };
	const text = command.text.trim();
	if (images.length === 0) return text ? { ok: true, text, images, shown: [] } : { ok: false, notice: "The phone sent an empty message." };
	if (agent === "codex") return { ok: false, notice: MIRROR_CODEX_NO_IMAGES };
	const thumbs = validateThumbs(command.thumbs, images.length);
	const shown = thumbs.length > 0 ? thumbs : images.map((image) => `data:${image.mediaType};base64,${image.data}`);
	return { ok: true, text, images, shown };
}
