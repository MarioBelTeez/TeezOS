/**
 * Mochi's drawings, and where they bend. Every pose is one drawing on a fine
 * grid; a joint takes the part of the grid inside its ellipse and turns or
 * moves it, softly fading out towards the edge. All places are fractions of
 * the drawing's width and height, y down.
 */

export type PoseId = "peek" | "jump" | "wave" | "wink" | "present" | "shock" | "dive" | "phew" | "focus" | "push" | "lean" | "heart";

/** Which of her springs moves the joint. */
export type Muscle = "earLeft" | "earRight" | "curl" | "tailLeft" | "tailRight" | "armLeft" | "armRight" | "head" | "restLeft" | "restRight";

export type Joint = {
	readonly muscle: Muscle;
	/** Centre and half size of the ellipse. */
	readonly area: readonly [x: number, y: number, rx: number, ry: number];
	readonly pivot: readonly [x: number, y: number];
};

export type Pose = {
	readonly width: number;
	readonly height: number;
	readonly joints: readonly Joint[];
	/** Centres and half size of the irises, where she can look around. */
	readonly eyes?: { readonly left: readonly [number, number]; readonly right: readonly [number, number]; readonly size: readonly [number, number] };
	/** Where another face goes over this one: x, y, width, height; `count` of them side by side. */
	readonly face?: { readonly area: readonly [number, number, number, number]; readonly count: number };
};

const j = (muscle: Muscle, x: number, y: number, rx: number, ry: number, px: number, py: number): Joint => ({ muscle, area: [x, y, rx, ry], pivot: [px, py] });

const LEAN = [
	j("earLeft", 0.2, 0.18, 0.13, 0.19, 0.29, 0.31), j("earRight", 0.67, 0.11, 0.14, 0.21, 0.57, 0.22), j("curl", 0.4, 0.05, 0.13, 0.15, 0.36, 0.17),
	j("tailRight", 0.75, 0.68, 0.13, 0.19, 0.67, 0.57), j("head", 0.43, 0.36, 0.62, 0.62, 0.5, 0.78),
	// Her sleeves lie on the logo's slopes.
	j("restLeft", 0.06, 0.9, 0.42, 0.42, 0.42, 0.99), j("restRight", 1, 0.9, 0.2, 0.42, 0.86, 0.95),
] as const;

export const POSES: Readonly<Record<PoseId, Pose>> = {
	peek: {
		width: 1451, height: 997,
		joints: [
			j("earLeft", 0.25, 0.15, 0.14, 0.24, 0.31, 0.32), j("earRight", 0.75, 0.15, 0.14, 0.24, 0.69, 0.32), j("curl", 0.5, 0.07, 0.12, 0.17, 0.45, 0.2),
			j("tailLeft", 0.28, 0.82, 0.1, 0.16, 0.32, 0.7), j("tailRight", 0.73, 0.82, 0.1, 0.16, 0.69, 0.7), j("head", 0.5, 0.4, 0.62, 0.62, 0.5, 0.85),
		],
		eyes: { left: [0.436, 0.572], right: [0.592, 0.572], size: [0.05, 0.085] },
		face: { area: [452 / 1451, 389 / 997, 620 / 1451, 400 / 997], count: 2 },
	},
	jump: {
		width: 1083, height: 1448,
		joints: [
			j("earLeft", 0.32, 0.09, 0.1, 0.12, 0.38, 0.17), j("earRight", 0.64, 0.08, 0.1, 0.11, 0.585, 0.14), j("curl", 0.45, 0.04, 0.1, 0.08, 0.42, 0.1),
			j("tailLeft", 0.34, 0.31, 0.11, 0.09, 0.4, 0.26), j("tailRight", 0.67, 0.3, 0.11, 0.09, 0.62, 0.25),
			j("armLeft", 0.1, 0.14, 0.27, 0.24, 0.3, 0.33), j("armRight", 0.87, 0.1, 0.27, 0.24, 0.7, 0.32),
		],
	},
	wave: {
		width: 1034, height: 1455,
		joints: [
			j("earLeft", 0.2, 0.12, 0.11, 0.14, 0.27, 0.2), j("earRight", 0.65, 0.08, 0.1, 0.12, 0.57, 0.15), j("curl", 0.4, 0.04, 0.11, 0.09, 0.36, 0.1),
			j("tailLeft", 0.27, 0.45, 0.12, 0.1, 0.32, 0.39), j("tailRight", 0.7, 0.43, 0.11, 0.1, 0.66, 0.37),
			j("armRight", 0.87, 0.11, 0.27, 0.33, 0.73, 0.4), j("head", 0.45, 0.22, 0.4, 0.3, 0.5, 0.43),
		],
	},
	wink: {
		width: 973, height: 1458,
		joints: [
			j("earLeft", 0.2, 0.12, 0.11, 0.12, 0.28, 0.18), j("earRight", 0.63, 0.08, 0.1, 0.12, 0.55, 0.14), j("curl", 0.42, 0.04, 0.12, 0.09, 0.36, 0.11),
			j("tailRight", 0.72, 0.41, 0.11, 0.1, 0.66, 0.34), j("armLeft", 0.31, 0.3, 0.17, 0.13, 0.2, 0.46), j("head", 0.45, 0.2, 0.45, 0.3, 0.5, 0.42),
		],
	},
	present: {
		width: 883, height: 1539,
		joints: [
			j("earLeft", 0.5, 0.09, 0.1, 0.08, 0.55, 0.14), j("earRight", 0.85, 0.06, 0.1, 0.08, 0.79, 0.11), j("curl", 0.64, 0.03, 0.12, 0.06, 0.61, 0.08),
			j("tailLeft", 0.56, 0.28, 0.1, 0.07, 0.6, 0.24), j("tailRight", 0.93, 0.27, 0.11, 0.07, 0.87, 0.22), j("armLeft", 0.12, 0.3, 0.42, 0.14, 0.56, 0.34),
			j("head", 0.7, 0.14, 0.4, 0.2, 0.7, 0.28),
		],
	},
	shock: {
		width: 942, height: 1532,
		joints: [
			j("earLeft", 0.23, 0.12, 0.11, 0.09, 0.3, 0.19), j("earRight", 0.68, 0.08, 0.11, 0.1, 0.6, 0.15), j("curl", 0.47, 0.03, 0.13, 0.08, 0.47, 0.12),
			j("tailLeft", 0.12, 0.29, 0.17, 0.12, 0.3, 0.29), j("tailRight", 0.74, 0.39, 0.1, 0.07, 0.68, 0.34),
			j("armLeft", 0.12, 0.47, 0.26, 0.15, 0.4, 0.45), j("armRight", 0.87, 0.2, 0.24, 0.2, 0.68, 0.42),
		],
	},
	dive: {
		width: 1496, height: 1007,
		joints: [
			j("earLeft", 0.28, 0.14, 0.1, 0.2, 0.32, 0.29), j("earRight", 0.71, 0.13, 0.12, 0.2, 0.62, 0.23), j("curl", 0.49, 0.06, 0.11, 0.14, 0.42, 0.18),
			j("tailRight", 0.81, 0.44, 0.16, 0.22, 0.69, 0.5), j("armLeft", 0.1, 0.66, 0.29, 0.4, 0.38, 0.66), j("armRight", 0.92, 0.72, 0.2, 0.3, 0.74, 0.72),
		],
	},
	phew: {
		width: 1362, height: 898,
		joints: [
			j("earLeft", 0.29, 0.45, 0.1, 0.14, 0.38, 0.37), j("earRight", 0.72, 0.44, 0.1, 0.14, 0.62, 0.37), j("curl", 0.5, 0.19, 0.12, 0.17, 0.44, 0.32),
			j("tailLeft", 0.33, 0.93, 0.08, 0.13, 0.35, 0.8), j("tailRight", 0.65, 0.93, 0.08, 0.13, 0.63, 0.8),
			j("armLeft", 0.15, 0.1, 0.22, 0.46, 0.21, 0.55), j("armRight", 0.83, 0.1, 0.22, 0.46, 0.77, 0.55),
		],
	},
	focus: {
		width: 1074, height: 1456,
		joints: [
			j("earLeft", 0.27, 0.09, 0.11, 0.13, 0.33, 0.17), j("earRight", 0.71, 0.09, 0.11, 0.13, 0.65, 0.17), j("curl", 0.5, 0.03, 0.12, 0.08, 0.45, 0.1),
			j("tailLeft", 0.23, 0.34, 0.14, 0.12, 0.33, 0.29), j("tailRight", 0.78, 0.34, 0.14, 0.12, 0.69, 0.29),
			j("armLeft", 0.17, 0.5, 0.24, 0.2, 0.28, 0.66), j("armRight", 0.83, 0.5, 0.24, 0.2, 0.72, 0.66),
		],
		face: { area: [366 / 1074, 286 / 1456, 360 / 1074, 250 / 1456], count: 1 },
	},
	push: {
		width: 1531, height: 1035,
		joints: [
			j("earLeft", 0.35, 0.12, 0.11, 0.2, 0.42, 0.24), j("earRight", 0.67, 0.11, 0.11, 0.2, 0.58, 0.22), j("curl", 0.5, 0.05, 0.1, 0.15, 0.46, 0.18),
			j("tailLeft", 0.16, 0.27, 0.22, 0.25, 0.31, 0.45), j("tailRight", 0.84, 0.27, 0.22, 0.25, 0.7, 0.45),
			j("armLeft", 0.13, 0.7, 0.28, 0.45, 0.36, 0.9), j("armRight", 0.85, 0.7, 0.28, 0.45, 0.64, 0.9),
		],
	},
	lean: {
		width: 1206, height: 1027,
		joints: [...LEAN, j("tailLeft", 0.27, 0.68, 0.13, 0.17, 0.35, 0.58)],
		eyes: { left: [0.427, 0.445], right: [0.57, 0.385], size: [0.045, 0.075] },
	},
	heart: { width: 1206, height: 1027, joints: [...LEAN, j("armLeft", 0.22, 0.5, 0.15, 0.24, 0.2, 0.78)] },
};

/** The most joints a pose has, for the shader's arrays. */
export const MAX_JOINTS = 8;
