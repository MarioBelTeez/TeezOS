/** Reactor's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** The first electrical pulse, in the dark. */
	spark: 0.16,
	/** The small light at the centre holds, and shows pieces of the machine. */
	light: 0.34,
	/** The rings are let go and start to turn. */
	turn: 0.6,
	/** Each ring stops in its place, the outer one first. */
	locks: [1.02, 1.26, 1.5, 1.74],
	/** The measuring lights come on, and energy starts to run through the channels. */
	calibrate: 1.84,
	/** The energy gathers. */
	charge: 2.3,
	/** Everything turns into line and the camera moves in. */
	align: 3,
	/** Held still, just before. */
	hold: 3.3,
	/** Ignition: the logo is lit, inside the machine. */
	ignite: 3.4,
	/** The highlight running over the logo. */
	sheenFrom: 3.72,
	sheenTo: 4.3,
	/** The machine draws back into the dark. */
	retract: 4,
	/** The last of it is gone; from here only the app's background is left behind the logo. */
	clear: 4.8,
	end: 5,
} as const;
