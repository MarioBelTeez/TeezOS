/**
 * What an AppImage adds to the environment so the app finds its own libraries.
 * A shell, git or an agent started from the app must not inherit it: the
 * library folder makes system programs load the wrong libraries, and ARGV0
 * changes what zsh believes it is called.
 */

type Env = Readonly<Record<string, string | undefined>>;

const LISTS = ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS"] as const;

/** A copy without the AppImage's own folders; the same variables everywhere else. */
export function withoutAppImage(env: Env): Record<string, string | undefined> {
	const mount = env["APPDIR"]?.replace(/\/+$/, "");
	if (!mount) return { ...env };
	const inside = (value: string): boolean => value === mount || value.startsWith(`${mount}/`);
	const clean: Record<string, string | undefined> = { ...env };
	for (const name of LISTS) {
		const value = env[name];
		if (value === undefined) continue;
		const kept = value.split(":").filter((entry) => entry && !inside(entry));
		if (kept.length > 0) clean[name] = kept.join(":");
		else delete clean[name];
	}
	if (inside(env["GSETTINGS_SCHEMA_DIR"]?.split(":")[0] ?? "")) delete clean["GSETTINGS_SCHEMA_DIR"];
	delete clean["ARGV0"];
	delete clean["OWD"];
	return clean;
}

/** Applies `next` to an environment in place, dropping what it no longer has (process.env cannot be replaced). */
export function replaceEnv(target: Record<string, string | undefined>, next: Env): void {
	for (const name of Object.keys(target)) if (next[name] === undefined) delete target[name];
	for (const [name, value] of Object.entries(next)) if (value !== undefined && target[name] !== value) target[name] = value;
}
