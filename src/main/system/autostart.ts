import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Start at login on Linux, where Electron's login item does nothing: a
 * desktop entry in the autostart folder, which GNOME, KDE, Xfce and the rest
 * read at sign-in.
 */

type Env = Readonly<Record<string, string | undefined>>;

export function autostartFile(env: Env, home: string): string {
	const config = env["XDG_CONFIG_HOME"];
	return path.posix.join(config?.startsWith("/") ? config : path.posix.join(home, ".config"), "autostart", "teezos.desktop");
}

/** What to start: the AppImage file itself, since the program inside it is only there while it runs. */
export function autostartTarget(env: Env, execPath: string): string {
	return env["APPIMAGE"] || execPath;
}

/** One argument of an Exec line, quoted as the desktop entry format asks: its own escapes first, then the string's. */
export function quoteExec(argument: string): string {
	const escaped = argument.replace(/(["`$\\])/g, "\\$1").replace(/\\/g, "\\\\").replace(/%/g, "%%");
	return `"${escaped}"`;
}

export function autostartEntry(target: string): string {
	return ["[Desktop Entry]", "Type=Application", "Name=TeezOS", `Exec=${quoteExec(target)}`, "Terminal=false", "X-GNOME-Autostart-enabled=true", ""].join("\n");
}

/** On when the entry is there and the desktop's own startup settings have not turned it off. */
export function autostartEnabled(content: string | null): boolean {
	return content !== null && !/^(Hidden\s*=\s*true|X-GNOME-Autostart-enabled\s*=\s*false)\s*$/im.test(content);
}

export function readAutostart(file: string): boolean {
	try {
		return autostartEnabled(readFileSync(file, "utf8"));
	} catch {
		return false;
	}
}

export function writeAutostart(file: string, target: string, enable: boolean): void {
	if (!enable) {
		rmSync(file, { force: true });
		return;
	}
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, autostartEntry(target), "utf8");
}
