import { describe, expect, test } from "vitest";
import { CREDITS, bugReportUrl } from "./about-links.ts";

describe("bugReportUrl", () => {
	test("opens a new issue on the public repo with the version and system filled in", () => {
		const url = new URL(bugReportUrl({ version: "0.4.9", electron: "39.1.0", platform: "win32" }));
		expect(`${url.origin}${url.pathname}`).toBe("https://github.com/MarioBelTeez/TeezOS/issues/new");
		expect(url.searchParams.get("labels")).toBe("bug");
		const body = url.searchParams.get("body") ?? "";
		expect(body).toContain("TeezOS 0.4.9");
		expect(body).toContain("Electron 39.1.0");
		expect(body).toContain("win32");
	});
});

describe("CREDITS", () => {
	test("every credit links to a real https page", () => {
		expect(CREDITS.length).toBeGreaterThan(5);
		for (const credit of CREDITS) expect(credit.url).toMatch(/^https:\/\/[^\s]+$/);
	});
});
