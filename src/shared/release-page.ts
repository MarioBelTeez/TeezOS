/** The page a version is downloaded from, for installs that cannot replace themselves. */
export function releasePage(version: string): string {
	return `https://github.com/MarioBelTeez/TeezOS/releases/tag/v${encodeURIComponent(version)}`;
}
