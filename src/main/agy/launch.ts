/**
 * How to start a short Antigravity CLI call (`agy models`, `agy -p /usage`)
 * without a console window flashing on screen.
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

/** A plain Windows drive path with nothing cmd.exe would act on. */
const SAFE_WINDOWS_PATH = /^[A-Za-z]:\\[^"&|<>^%\r\n]+$/;
/** Words only: a flag, a subcommand or a slash command. */
const SAFE_WORD = /^[A-Za-z0-9/._-]+$/;

export function agyLaunch(agyPath: string, args: readonly string[], platform: NodeJS.Platform, comspec: string | undefined): AgyLaunch {
	const direct: AgyLaunch = { file: agyPath, args, verbatim: false };
	if (platform !== "win32") return direct;
	if (!SAFE_WINDOWS_PATH.test(agyPath) || !args.every((arg) => SAFE_WORD.test(arg))) return direct;
	// `/s` strips the outer pair of quotes, leaving the quoted path and the words.
	const inner = [`"${agyPath}"`, ...args].join(" ");
	return { file: comspec && comspec.length > 0 ? comspec : "cmd.exe", args: ["/d", "/s", "/c", `"${inner}"`], verbatim: true };
}
