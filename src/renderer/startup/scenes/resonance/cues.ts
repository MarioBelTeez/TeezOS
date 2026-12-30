/** Resonance's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** A switch, far away: one point of phosphor. */
	power: 0.1,
	/** The point runs out into a line. */
	line: 0.17,
	/** The line opens onto the world. */
	open: 0.34,
	/** The picture is steady; the camera glides forwards. */
	world: 0.62,
	/** The four notes. Each one finds its glass. */
	tones: [1.8, 2.1, 2.4, 2.7],
	/** Everything in tune starts to move together. */
	converge: 2.95,
	/** The pieces touch: one logo, of glass. */
	lock: 3.66,
	/** The camera has arrived. */
	settle: 4.05,
	/** The world fades; a last colour runs along the edges. */
	memory: 4.1,
	chime: 4.18,
	glintFrom: 4.22,
	glintTo: 4.72,
	/** Only the logo is left. */
	clear: 4.92,
	end: 5.2,
} as const;
