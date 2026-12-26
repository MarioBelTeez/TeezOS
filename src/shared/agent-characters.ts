export const WORKER_CHARACTERS = ["ember", "astra", "prism", "sprocket", "pip"] as const;
export type CharacterChoice = (typeof WORKER_CHARACTERS)[number] | "random";

export const DEFAULT_CHARACTERS = {
	opus: "ember", sonnet: "prism", haiku: "pip", fable: "ember",
	astra: "astra", sol: "sprocket", terra: "prism", luna: "pip",
	gemini: "prism", claude: "ember", codex: "sprocket", other: "pip",
} as const satisfies Record<string, CharacterChoice>;

export type ModelKey = keyof typeof DEFAULT_CHARACTERS;
export type CharacterSettings = Readonly<Record<ModelKey, CharacterChoice>>;
export const MODEL_KEYS = Object.keys(DEFAULT_CHARACTERS) as ModelKey[];

export function readCharacters(raw: unknown): CharacterSettings {
	const result: Record<ModelKey, CharacterChoice> = { ...DEFAULT_CHARACTERS };
	if (!raw || typeof raw !== "object") return result;
	for (const key of MODEL_KEYS) {
		const value = (raw as Record<string, unknown>)[key];
		if (value === "random" || WORKER_CHARACTERS.some(id => id === value)) result[key] = value as CharacterChoice;
	}
	return result;
}
