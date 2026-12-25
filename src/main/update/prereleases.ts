/**
 * One look for a newer version. Pre-releases (test versions) come first when
 * the user asked for them; then the normal releases, because the library may
 * settle on an older pre-release and miss the finished version after it.
 */

export type Checker = {
	allowPrerelease: boolean;
	checkForUpdates: () => Promise<{ readonly isUpdateAvailable: boolean } | null>;
};

export async function checkReleases(updater: Checker, prereleases: boolean): Promise<void> {
	if (prereleases) {
		updater.allowPrerelease = true;
		const found = await updater.checkForUpdates();
		if (found?.isUpdateAvailable) return;
	}
	updater.allowPrerelease = false;
	await updater.checkForUpdates();
}
