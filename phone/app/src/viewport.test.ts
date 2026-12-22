import { describe, expect, it } from "vitest";
import { shellLayout, type ViewportSample } from "./viewport.ts";

// iPhone 15 Pro Max: 430 x 932 CSS px, 59 px status bar, 34 px home indicator.
const installed: ViewportSample = { visualHeight: 932, innerHeight: 932, innerWidth: 430, screenWidth: 430, screenHeight: 932, standalone: true, landscape: false, typing: false };

describe("shellLayout", () => {
	it("fills the screen in the installed app", () => {
		expect(shellLayout(installed)).toEqual({ height: 932, keyboard: false });
	});

	it("still fills the screen when iOS reports the viewport short by the status bar (the black band under the tab bar)", () => {
		expect(shellLayout({ ...installed, visualHeight: 873, innerHeight: 873 })).toEqual({ height: 932, keyboard: false });
	});

	it("follows the visual viewport while typing with the keyboard up", () => {
		expect(shellLayout({ ...installed, visualHeight: 560, typing: true })).toEqual({ height: 560, keyboard: true });
	});

	it("ignores a viewport left shrunken once nothing has focus (the keyboard is down)", () => {
		expect(shellLayout({ ...installed, visualHeight: 560, innerHeight: 560 })).toEqual({ height: 932, keyboard: false });
	});

	it("uses the short side of the screen in landscape", () => {
		expect(shellLayout({ ...installed, landscape: true, innerWidth: 932, visualHeight: 430, innerHeight: 430 })).toEqual({ height: 430, keyboard: false });
	});

	it("trusts a window much smaller than the screen (iPad split view)", () => {
		expect(shellLayout({ ...installed, innerWidth: 694, screenWidth: 1024, screenHeight: 1366, visualHeight: 900, innerHeight: 900 })).toEqual({ height: 900, keyboard: false });
	});

	it("leaves the height to CSS in Safari", () => {
		expect(shellLayout({ ...installed, standalone: false, visualHeight: 739, innerHeight: 739 })).toEqual({ height: null, keyboard: false });
		expect(shellLayout({ ...installed, standalone: false, visualHeight: 400, innerHeight: 739, typing: true })).toEqual({ height: 400, keyboard: true });
	});
});
