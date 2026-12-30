/** Overdrive's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** The ignition switch. */
	ignition: 0.1,
	/** Close views of the machine, one cut each: carbon, turbine, gears, exhaust. */
	macros: [0.18, 0.38, 0.54, 0.7],
	/** The start gantry. */
	grid: 0.86,
	/** Five red lights, one after another. */
	lights: [0.96, 1.1, 1.24, 1.38, 1.52],
	/** All lights out: away. */
	launch: 1.8,
	/** Where each upward gear change begins; the revs take about 0.17 to slide down. */
	gears: [2.66, 3.5],
	/** Out of the tunnel: a night track, seen straight from above. The car is already flying in from the left. */
	track: 4.2,
	/** It lays down the crossbar of the T... */
	barFrom: 4.42,
	barTo: 4.68,
	/** ...drifts through a hairpin until it points down the stem... */
	stemFrom: 5.3,
	/** ...and is past the stem's tip. */
	stemTo: 5.68,
	/** The rest of the logo lights up behind it, from the bottom to the pixels. */
	traceFrom: 5.66,
	traceTo: 5.96,
	/** Everything stops. Nothing is heard. */
	silence: 6.02,
	/** One blow: the logo, in titanium. */
	impact: 6.14,
	/** A studio light passes over it. */
	sweepFrom: 6.3,
	sweepTo: 6.9,
	/** The last click: the red light holds. */
	click: 7.0,
	/** Only the logo is left. */
	clear: 7.2,
	end: 7.44,
} as const;
