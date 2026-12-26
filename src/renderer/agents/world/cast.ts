/**
 * The cast of the live map: who plays which model, and the shape of the
 * sprite atlas they are drawn from. The atlas itself is `cast.png`, described
 * frame by frame in `atlas.ts`; adding a character means adding its row there
 * and a rule in `castFor`.
 */

export const CAST_IDS = ["orchestrator", "ember", "astra", "prism", "sprocket", "pip"] as const;
/** orchestrator: a chat with agents. ember: Claude. astra: GPT Astra. prism: Gemini. sprocket: other GPT and Codex models. pip: anything else. */
export type CastId = (typeof CAST_IDS)[number];

/** What a character's face and body are doing. The state machine picks one; the atlas says which frames that is. */
export const POSES = ["idle", "blink", "think", "work", "send", "cheer", "worry", "rest"] as const;
export type Pose = (typeof POSES)[number];

/** Small things that fly, orbit or drift. */
export const PROPS = ["instruction", "document", "picture", "gear", "sparkle", "shard", "dust", "zzz", "question"] as const;
export type Prop = (typeof PROPS)[number];

/** A rectangle in `cast.png`, in its own pixels. */
export type Frame = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export type Clip = {
	readonly frames: readonly Frame[];
	/** 8 to 12 for movement; a held pose has one frame and any rate. */
	readonly fps: number;
	readonly loop: boolean;
};

/** A point inside a character's cell, from its top left. */
export type Anchor = { readonly x: number; readonly y: number };

export type CastSheet = {
	/** The side of its square cell: 48 for agents, 64 for the orchestrator, so both share one pixel size. */
	readonly cell: number;
	readonly poses: Readonly<Record<Pose, Clip>>;
	/** Where packets leave and land: the chest. */
	readonly core: Anchor;
	/** The middle of its lowest visible row, for its shadow and its name. */
	readonly foot: Anchor;
	/** The top of its head, for what it thinks or worries about. */
	readonly head: Anchor;
	/** Its glow and particles, "r g b" as the theme writes its accent. */
	readonly light: string;
};

export type Atlas = {
	readonly cast: Readonly<Record<CastId, CastSheet>>;
	readonly props: Readonly<Record<Prop, Clip>>;
};

/** Who plays a model. `leads` is a chat that has agents of its own. */
export function castFor(model: string, leads: boolean): CastId {
	if (leads) return "orchestrator";
	const id = model.toLowerCase();
	if (/claude|opus|sonnet|haiku|fable/.test(id)) return "ember";
	if (id.includes("astra")) return "astra";
	if (id.includes("gemini")) return "prism";
	if (/^gpt|codex/.test(id)) return "sprocket";
	return "pip";
}
