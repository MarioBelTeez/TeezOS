import { describe, expect, test, vi } from "vitest";
import { installUpdateNow } from "./updater.ts";

describe("installUpdateNow", () => {
	test("passes isSilent=true and isForceRunAfter=true so updates never show the NSIS wizard", () => {
		const quitAndInstall = vi.fn();
		installUpdateNow({ quitAndInstall });
		expect(quitAndInstall).toHaveBeenCalledWith(true, true);
	});
});
