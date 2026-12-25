import { expect, test } from "vitest";
import { checkReleases, type Checker } from "./prereleases.ts";

function updater(available: { readonly pre: boolean; readonly normal: boolean }): Checker & { readonly looked: string[] } {
	const looked: string[] = [];
	return {
		looked,
		allowPrerelease: true,
		async checkForUpdates() {
			looked.push(this.allowPrerelease ? "pre" : "normal");
			return { isUpdateAvailable: this.allowPrerelease ? available.pre : available.normal };
		},
	};
}

test("without the option only normal releases are looked at", async () => {
	const u = updater({ pre: true, normal: false });
	await checkReleases(u, false);
	expect(u.looked).toEqual(["normal"]);
});

test("with it a newer pre-release is taken", async () => {
	const u = updater({ pre: true, normal: true });
	await checkReleases(u, true);
	expect(u.looked).toEqual(["pre"]);
});

test("with it and no newer pre-release, a newer normal release is still found", async () => {
	const u = updater({ pre: false, normal: true });
	await checkReleases(u, true);
	expect(u.looked).toEqual(["pre", "normal"]);
});
