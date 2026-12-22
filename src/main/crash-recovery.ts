/**
 * Caps automatic renderer reloads after `render-process-gone` so a broken
 * page cannot spin in an endless crash/reload loop.
 */

export class CrashLoopGuard {
	readonly #maxReloads: number;
	readonly #windowMs: number;
	readonly #now: () => number;
	#timestamps: number[] = [];

	constructor(options: { readonly maxReloads?: number; readonly windowMs?: number; readonly now?: () => number } = {}) {
		this.#maxReloads = options.maxReloads ?? 3;
		this.#windowMs = options.windowMs ?? 60_000;
		this.#now = options.now ?? (() => Date.now());
	}

	/** Record a crash and decide whether to auto-reload or stop and alert the user. */
	record(): { readonly shouldReload: boolean; readonly count: number } {
		const now = this.#now();
		this.#timestamps = this.#timestamps.filter((t) => now - t < this.#windowMs);
		this.#timestamps.push(now);
		const count = this.#timestamps.length;
		return { shouldReload: count <= this.#maxReloads, count };
	}

	reset(): void {
		this.#timestamps = [];
	}
}
