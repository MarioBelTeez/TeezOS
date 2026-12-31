import { expect, test } from "vitest";
import { replaceEnv, withoutAppImage } from "./appimage.ts";

const MOUNT = "/tmp/.mount_TeezOSab12";

test("what the AppImage added goes, the rest stays", () => {
	const clean = withoutAppImage({
		APPDIR: MOUNT,
		APPIMAGE: "/home/a/TeezOS.AppImage",
		ARGV0: "./TeezOS.AppImage",
		OWD: "/home/a",
		PATH: `${MOUNT}:${MOUNT}/usr/sbin:/usr/bin:/bin`,
		LD_LIBRARY_PATH: `${MOUNT}/usr/lib:`,
		XDG_DATA_DIRS: `${MOUNT}/usr/share/:/usr/share`,
		GSETTINGS_SCHEMA_DIR: `${MOUNT}/usr/share/glib-2.0/schemas:`,
		HOME: "/home/a",
	});
	// APPIMAGE stays: the updater replaces that file.
	expect(clean).toEqual({ APPDIR: MOUNT, APPIMAGE: "/home/a/TeezOS.AppImage", PATH: "/usr/bin:/bin", XDG_DATA_DIRS: "/usr/share", HOME: "/home/a" });
});

test("a folder that only starts with the same letters is not the AppImage's", () => {
	expect(withoutAppImage({ APPDIR: MOUNT, PATH: `${MOUNT}2/bin:/bin` })["PATH"]).toBe(`${MOUNT}2/bin:/bin`);
});

test("unchanged outside an AppImage", () => {
	const env = { PATH: "/usr/bin", LD_LIBRARY_PATH: "/opt/cuda/lib", ARGV0: "x" };
	expect(withoutAppImage(env)).toEqual(env);
});

test("replaceEnv updates in place", () => {
	const target: Record<string, string | undefined> = { A: "1", B: "2" };
	replaceEnv(target, { B: "3", C: "4", D: undefined });
	expect(target).toEqual({ B: "3", C: "4" });
});
