/** Mochi's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** Somebody taps on the inside of the glass. */
	knock1: 0.15,
	knock2: 0.42,
	/** Two ears, then two eyes, over the bottom edge. */
	ears: 0.62,
	eyes: 0.86,
	blink1: 1.03,
	blink2: 1.17,
	lookLeft: 1.26,
	lookRight: 1.38,
	/** She sees you. */
	notice: 1.52,
	jump: 1.82,
	land: 2.08,
	/** "Yahhoo!" */
	hello: 2.12,
	wink: 2.72,
	/** Look what I have. */
	present: 3.02,
	/** It slides out of its window. */
	slip: 3.36,
	/** Time stops. "Eh?!" */
	shock: 3.5,
	dive: 3.8,
	catch: 4.06,
	sigh: 4.18,
	/** Cheeks full, eyes shut, the circle turns. */
	magic: 4.42,
	open: 4.82,
	/** "Yoisho!" */
	push: 4.97,
	/** The heart fills the screen, and bursts into the logo. */
	fill: 5.12,
	burst: 5.3,
	/** "Jaaan!" */
	lean: 5.5,
	crown: 5.74,
	/** A finger heart, a wink and a giggle. */
	heart: 6.08,
	duck: 6.5,
	/** Only the ears still show. */
	ears2: 6.6,
	gone: 6.72,
	/** The floating heart opens onto the app. */
	wipe: 6.6,
	clear: 6.94,
	end: 7,
} as const;
