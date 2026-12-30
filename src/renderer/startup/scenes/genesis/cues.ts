/** Genesis's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** The lights come up: from the app's dark background to the pearl room. */
	lightsUp: 0.42,
	/** The far point of energy is first seen. */
	spark: 0.22,
	/** It sets off, drawing the ribbon. */
	launch: 0.5,
	/** It passes closest to the camera. */
	flyby: 1.12,
	/** It falls into orbit. */
	orbit: 1.6,
	/** The sphere starts to close in on itself. */
	compress: 2.15,
	/** All the energy is let go: the logo is there. */
	release: 2.6,
	/** The light running over the logo. */
	sheenFrom: 2.85,
	sheenTo: 3.45,
	/** The lights go down to the app's background; the logo stays lit. */
	duskFrom: 3.4,
	end: 4,
} as const;
