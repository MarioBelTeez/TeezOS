import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { builderArgs, hostTarget, releaseAssets, releaseTargets } from "./build-plan.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
	build: Record<"mac" | "linux", { artifactName: string; target: { target: string; arch: string[] }[] }> & { productName: string };
};

test("each system builds its own target", () => {
	expect((["win32", "darwin", "linux"] as const).map(hostTarget)).toEqual(["win", "mac", "linux"]);
	expect(builderArgs("win32", {})).toEqual(["--win"]);
	expect(builderArgs("linux", {})).toEqual(["--linux"]);
});

test("a Mac signs ad hoc only when there is no certificate", () => {
	expect(builderArgs("darwin", {})).toEqual(["--mac", "-c.mac.identity=-"]);
	expect(builderArgs("darwin", { CSC_LINK: "cert.p12" })).toEqual(["--mac"]);
	expect(builderArgs("darwin", { CSC_NAME: "Someone (AAAA)" })).toEqual(["--mac"]);
});

describe("releaseAssets", () => {
	test("Windows: the installer, its blockmap and latest.yml", () => {
		expect(releaseAssets("win", "TeezOS", "1.6.0")).toEqual(["latest.yml", "TeezOS-Setup-1.6.0.exe", "TeezOS-Setup-1.6.0.exe.blockmap"]);
	});

	// electron-builder names x64 differently per format.
	const ARCH: Record<string, string> = { AppImage: "x86_64", deb: "amd64" };
	test.each(["mac", "linux"] as const)("%s: the names package.json gives, for every target and arch in it", (target) => {
		const { artifactName, target: formats } = pkg.build[target];
		const named = formats.flatMap(({ target: ext, arch }) =>
			arch.map((name) =>
				artifactName
					.replace("${productName}", pkg.build.productName)
					.replace("${version}", "1.6.0")
					.replace("${arch}", name === "x64" ? (ARCH[ext] ?? name) : name)
					.replace("${ext}", ext),
			),
		);
		expect(new Set(releaseAssets(target, "TeezOS", "1.6.0"))).toEqual(new Set([`latest-${target}.yml`, ...named]));
	});
});

describe("releaseTargets", () => {
	test("by default Windows alone on Windows, and Windows plus this system elsewhere", () => {
		expect(releaseTargets(undefined, "win")).toEqual(["win"]);
		expect(releaseTargets("", "mac")).toEqual(["win", "mac"]);
		expect(releaseTargets(undefined, "linux")).toEqual(["win", "linux"]);
	});

	test("RELEASE_PLATFORMS decides, and a typo is an error", () => {
		expect(releaseTargets("linux, Win,mac", "win")).toEqual(["win", "mac", "linux"]);
		expect(() => releaseTargets("win,macos", "win")).toThrow(/macos/);
	});
});
