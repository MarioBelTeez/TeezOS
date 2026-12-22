import type { ApiResult } from "./api.ts";

/**
 * A message from the PC tab, and whether the PC got it.
 *
 * Every send carries an id. The server holds the request until the PC
 * confirms that id (about 10 s at most), so "sent" means the PC acted on it,
 * not that a half-dead connection swallowed it. When the PC does not confirm,
 * the text and pictures stay in the box with a Retry; the retry keeps the
 * same id, so a message that did arrive (its confirmation lost on the way) is
 * not acted on twice. Changing the message makes it a new one, with a new id.
 */

export type SendAttempt = { readonly id: string; readonly text: string; readonly images: readonly unknown[] };

/**
 * `delivered`: the PC confirmed it. `sent`: an older PC or server that never
 * confirms; it went out as before and nothing more is known (no tick shown).
 * `not-delivered`: the PC did not confirm in time (Retry). `failed`: refused or offline.
 */
export type SendOutcome = "delivered" | "sent" | "not-delivered" | "failed";

export function newCommandId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The attempt for this message: the previous one when it is the same message (a retry), else a fresh id. */
export function attemptFor(previous: SendAttempt | null, text: string, images: readonly unknown[], makeId: () => string = newCommandId): SendAttempt {
	const same = previous !== null && previous.text === text && previous.images.length === images.length && previous.images.every((image, i) => image === images[i]);
	return same ? previous : { id: makeId(), text, images };
}

export function outcomeOf(result: ApiResult<{ delivered?: boolean | null } | undefined>): SendOutcome {
	if (result.ok) return result.data?.delivered === true ? "delivered" : "sent";
	return result.status === 504 ? "not-delivered" : "failed";
}
