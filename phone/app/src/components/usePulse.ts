import { useEffect, useState } from "react";
import { request } from "../api.ts";
import { needsYouCount, showBadge, type BadgeNavigator } from "../badge.ts";
import type { PcList } from "../pc-stream.ts";

/**
 * The shell's own light poll of the PC list, whatever tab is shown: keeps
 * the app-icon badge on the "Needs you" count, and says when the server
 * cannot be reached (the app then opened from its offline copy, or lost the
 * tailnet), for the offline banner.
 */

const PULSE_MS = 20_000;

export function usePulse(): { offline: boolean } {
	const [unreachable, setUnreachable] = useState(false);
	const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));

	useEffect(() => {
		let stopped = false;
		const check = async (): Promise<void> => {
			if (document.visibilityState !== "visible") return;
			const result = await request<PcList>("/api/mirror");
			if (stopped) return;
			setUnreachable(!result.ok && result.offline);
			if (result.ok) void showBadge(navigator as BadgeNavigator, needsYouCount(result.data.chats));
		};
		const onVisible = (): void => void check();
		const onOnline = (): void => {
			setOnline(true);
			void check();
		};
		const onOffline = (): void => setOnline(false);
		void check();
		const timer = setInterval(() => void check(), PULSE_MS);
		document.addEventListener("visibilitychange", onVisible);
		window.addEventListener("online", onOnline);
		window.addEventListener("offline", onOffline);
		return () => {
			stopped = true;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener("online", onOnline);
			window.removeEventListener("offline", onOffline);
		};
	}, []);

	return { offline: unreachable || !online };
}
