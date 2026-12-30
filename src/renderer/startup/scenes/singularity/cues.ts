/** Singularity's moments, in seconds. Picture and sound both read them from here. */
export const CUES = {
	/** Specks of light come out of the dark. */
	wake: 0.08,
	/** Something starts to pull on them. */
	pull: 0.7,
	/** Everything runs in one great vortex. */
	vortex: 1.3,
	/** It falls inwards, faster and faster. */
	collapse: 1.8,
	/** All of it is in one point. */
	point: 2.8,
	/** After a moment of nothing, it lets go. */
	burst: 3,
	/** The specks find their places in the logo. */
	gather: 3.12,
	/** The logo is solid. */
	solid: 3.62,
	/** The highlight running over the logo. */
	sheenFrom: 3.66,
	sheenTo: 4.15,
	/** The last loose specks go out. */
	clear: 4.35,
	end: 4.5,
} as const;
