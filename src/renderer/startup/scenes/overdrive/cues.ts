/** Overdrive's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** The ignition switch. */
	ignition: 0.1,
	/** Close views of the machine, one cut each: carbon, turbine, gears, exhaust. */
	macros: [0.18, 0.38, 0.54, 0.7],
	/** The start gantry. */
	grid: 0.86,
	/** Five red lights, one after another, far enough apart that each has its own beep. */
	lights: [0.96, 1.2, 1.44, 1.68, 1.92],
	/** All five turn green: away. */
	launch: 2.34,
	/** Where each upward gear change begins; the revs take about 0.17 to slide down. */
	gears: [3.2, 4.04],
	/** Out of the tunnel: a night track, seen straight from above. The car is already flying in from the left. */
	track: 4.74,
	/** It lays down the crossbar of the T... */
	barFrom: 4.96,
	barTo: 5.22,
	/** ...drifts through a hairpin until it points down the stem... */
	stemFrom: 5.84,
	/** ...and is past the stem's tip. */
	stemTo: 6.22,
	/** The rest of the logo lights up behind it, from the bottom to the pixels. */
	traceFrom: 6.2,
	traceTo: 6.5,
	/** Everything stops. Nothing is heard. */
	silence: 6.56,
	/** One blow: the logo, in titanium. */
	impact: 6.68,
	/** A studio light passes over it. */
	sweepFrom: 6.84,
	sweepTo: 7.44,
	/** The last click: the red light holds. */
	click: 7.54,
	/** Only the logo is left. */
	clear: 7.74,
	end: 7.98,
} as const;
