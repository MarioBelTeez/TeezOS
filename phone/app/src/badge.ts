import type { MirrorListItem } from "../../../src/shared/mirror.ts";

/**
 * The app-icon badge: how many PC chats wait on the user (an approval or a
 * question), the same count as the "Needs you" rows. Pushes set it while the
 * app is closed (the service worker); the open app keeps it right.
 */

export type BadgeNavigator = { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

export function needsYouCount(chats: readonly Pick<MirrorListItem, "waiting">[]): number {
	return chats.filter((chat) => chat.waiting).length;
}

/** Sets or clears the badge; a browser without badges (or one that refuses) is left alone. */
export async function showBadge(nav: BadgeNavigator, count: number): Promise<void> {
	try {
		if (count > 0) await nav.setAppBadge?.(count);
		else await nav.clearAppBadge?.();
	} catch {
		// No badge here: nothing else depends on it.
	}
}
