/**
 * How to start a CLI agent on Windows without a console window flashing on
 * screen: the short `agy` calls (`agy models`, `agy -p /usage`), every
 * Antigravity chat turn, and Codex's `app-server` (see `defaultSpawn`).
 *
 * `windowsHide` hides the window of the process we start, but `agy.exe` starts
 * `agy.exe --version` itself now and then, and run directly it owns no console
 * the child could share, so the child gets a console of its own: with Windows
 * Terminal as the default terminal that is a visible window. Started through
 * `cmd.exe`, the hidden console belongs to cmd and agy and its children
 * inherit it.
 */

export type AgyLaunch = {
	readonly file: string;
	readonly args: readonly string[];
	/** Pass the arguments to Windows exactly as built (cmd.exe parses its own command line). */
	readonly verbatim: boolean;
};

/**
 * A plain Windows drive path with nothing cmd.exe would act on. No trailing
 * backslash: inside quotes, `\"` would escape the closing quote.
 */
const SAFE_WINDOWS_PATH = /^[A-Za-z]:\\[^"&|<>^%\r\n]*[^"&|<>^%\r\n\\]$/;
/** Words only: a flag (`-p=` included), a subcommand, a model id, a slash command, or a Codex setting (`a.b=http://host:1/v1`, `x=['Y']`). */
const SAFE_WORD = /^[A-Za-z0-9/._=:[\]'-]+$/;

/** A word as it is, a path in quotes; null when the argument cannot go through cmd.exe safely. */
function quoteArg(arg: string): string | null {
	if (SAFE_WORD.test(arg)) return arg;
	if (SAFE_WINDOWS_PATH.test(arg)) return `"${arg}"`;
	return null;
}

export function agyLaunch(agyPath: string, args: readonly string[], platform: NodeJS.Platform, comspec: string | undefined): AgyLaunch {
	const direct: AgyLaunch = { file: agyPath, args, verbatim: false };
	if (platform !== "win32") return direct;
	if (!SAFE_WINDOWS_PATH.test(agyPath)) return direct;
	const quoted = args.map(quoteArg);
	if (quoted.some((arg) => arg === null)) return direct;
	// `/s` strips the outer pair of quotes, leaving the quoted paths and the words.
	const inner = [`"${agyPath}"`, ...quoted].join(" ");
	return { file: comspec && comspec.length > 0 ? comspec : "cmd.exe", args: ["/d", "/s", "/c", `"${inner}"`], verbatim: true };
}
