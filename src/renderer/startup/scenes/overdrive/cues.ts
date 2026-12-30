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
	/** The tunnel opens into the wind tunnel. */
	wind: 4.2,
	/** The air has found a shape. */
	shape: 4.52,
	/** Everything stops. Nothing is heard. */
	silence: 4.98,
	/** One blow: the logo, in titanium. */
	impact: 5.1,
	/** A studio light passes over it. */
	sweepFrom: 5.26,
	sweepTo: 5.86,
	/** The last click: the red light holds. */
	click: 5.96,
	/** Only the logo is left. */
	clear: 6.16,
	end: 6.4,
} as const;
