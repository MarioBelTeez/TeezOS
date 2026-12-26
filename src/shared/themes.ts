/**
 * Colour themes. Each one overrides the CSS colour tokens from index.css
 * (`--color-red`, `--color-bg`, …) at runtime, so every Tailwind class built
 * on them follows. Palettes match SteamFamTrack's Themes so the two apps agree.
 *
 * Each theme is "dark" or "light". A light theme also swaps Tailwind's
 * `--color-white` for its text colour, so the many `text-white` emphasis
 * classes and `bg-white/5` hover tints turn dark-on-light instead of
 * vanishing. Anything that paints its own colours (the editor, the terminal,
 * the Brain graph) reads `scheme` and picks a palette for it.
 */

export const THEME_IDS = [
	"belteez-crimson",
	"steam-blue",
	"midnight-blurple",
	"catppuccin-mocha",
	"nord-frost",
	"clean-dark",
	"gruvbox-ember",
	"honeycomb",
	"everforest",
	"phosphor",
	"solarized-lagoon",
	"tokyo-night",
	"dracula",
	"synthwave-84",
	"mocha-roast",
	"belteez-paper",
	"catppuccin-latte",
	"solarized-light",
	"everforest-light",
	"rose-pine-dawn",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID: ThemeId = "belteez-crimson";

export type ThemeTokens = {
	/** The accent. Named "red" because every class and token in the app is. */
	readonly red: string;
	readonly redHot: string;
	/** The accent as "r g b", for translucent uses: rgb(var(--color-red-rgb) / 0.2). */
	readonly redRgb: string;
	/** Text on a solid accent fill: white on dark accents, near-black on pastel ones. */
	readonly onRed: string;
	readonly bg: string;
	readonly surface: string;
	readonly surface2: string;
	readonly border: string;
	readonly muted: string;
	readonly text: string;
};

export type ThemeScheme = "dark" | "light";

export type Theme = {
	readonly id: ThemeId;
	readonly name: string;
	readonly tagline: string;
	readonly scheme: ThemeScheme;
	readonly tokens: ThemeTokens;
};

export const THEMES: readonly Theme[] = [
	{
		id: "belteez-crimson",
		name: "BelTeez Crimson",
		tagline: "The original: signature red on obsidian",
		scheme: "dark",
		tokens: {
			red: "#e8002d",
			redHot: "#ff1744",
			redRgb: "232 0 45",
			onRed: "#ffffff",
			bg: "#050307",
			surface: "#0e0a0d",
			surface2: "#161015",
			border: "#2a1f24",
			muted: "#958289",
			text: "#f5f0f2",
		},
	},
	{
		id: "steam-blue",
		name: "Steam Deck Blue",
		tagline: "Big Picture navy and electric sky blue",
		scheme: "dark",
		tokens: {
			red: "#1a9fff",
			redHot: "#47b5ff",
			redRgb: "26 159 255",
			onRed: "#07121b",
			bg: "#0d131a",
			surface: "#151f2b",
			surface2: "#1c2a3b",
			border: "#2a3e54",
			muted: "#93a7bc",
			text: "#f3f8fc",
		},
	},
	{
		id: "midnight-blurple",
		name: "Midnight Blurple",
		tagline: "Cozy indigo with crisp blurple highlights",
		scheme: "dark",
		tokens: {
			red: "#7c6bff",
			redHot: "#9485ff",
			redRgb: "124 107 255",
			onRed: "#ffffff",
			bg: "#0c0d14",
			surface: "#131521",
			surface2: "#1b1e30",
			border: "#2c314a",
			muted: "#9aa0bc",
			text: "#f5f6fc",
		},
	},
	{
		id: "catppuccin-mocha",
		name: "Catppuccin Violet",
		tagline: "Soothing dark crust with pastel mauve",
		scheme: "dark",
		tokens: {
			red: "#cba6f7",
			redHot: "#dec2ff",
			redRgb: "203 166 247",
			onRed: "#11111b",
			bg: "#11111b",
			surface: "#181825",
			surface2: "#1e1e2e",
			border: "#313244",
			muted: "#a6adc8",
			text: "#cdd6f4",
		},
	},
	{
		id: "nord-frost",
		name: "Nord Frost",
		tagline: "Low-strain arctic slate and glacier blue",
		scheme: "dark",
		tokens: {
			red: "#88c0d0",
			redHot: "#a3d4e2",
			redRgb: "136 192 208",
			onRed: "#161b22",
			bg: "#1c212b",
			surface: "#242a36",
			surface2: "#2e3440",
			border: "#3e4759",
			muted: "#a6b2c5",
			text: "#eceff4",
		},
	},
	{
		id: "clean-dark",
		name: "Obsidian Dark",
		tagline: "Neutral carbon with electric cyan",
		scheme: "dark",
		tokens: {
			red: "#38bdf8",
			redHot: "#7dd3fc",
			redRgb: "56 189 248",
			onRed: "#07131a",
			bg: "#09090b",
			surface: "#111114",
			surface2: "#18181d",
			border: "#27272f",
			muted: "#a1a1aa",
			text: "#fafafa",
		},
	},
	{
		id: "gruvbox-ember",
		name: "Gruvbox Ember",
		tagline: "Retro browns and glowing orange",
		scheme: "dark",
		tokens: {
			red: "#fe8019",
			redHot: "#ffa04d",
			redRgb: "254 128 25",
			onRed: "#1d2021",
			bg: "#1d2021",
			surface: "#282828",
			surface2: "#32302f",
			border: "#504945",
			muted: "#bdae93",
			text: "#fbf1c7",
		},
	},
	{
		id: "honeycomb",
		name: "Honeycomb",
		tagline: "Black and honey yellow",
		scheme: "dark",
		tokens: {
			red: "#fabd2f",
			redHot: "#ffd566",
			redRgb: "250 189 47",
			onRed: "#1a1405",
			bg: "#100d06",
			surface: "#19150b",
			surface2: "#231d10",
			border: "#3d331c",
			muted: "#b3a582",
			text: "#fbf3dc",
		},
	},
	{
		id: "everforest",
		name: "Everforest",
		tagline: "Mossy greens under a grey sky",
		scheme: "dark",
		tokens: {
			red: "#a7c080",
			redHot: "#c0d79c",
			redRgb: "167 192 128",
			onRed: "#232a2e",
			bg: "#232a2e",
			surface: "#2d353b",
			surface2: "#343f44",
			border: "#475258",
			muted: "#a7b3aa",
			text: "#e6dcc4",
		},
	},
	{
		id: "phosphor",
		name: "Phosphor",
		tagline: "Neon green on an old terminal",
		scheme: "dark",
		tokens: {
			red: "#39ff6a",
			redHot: "#8bffa6",
			redRgb: "57 255 106",
			onRed: "#031207",
			bg: "#030805",
			surface: "#08110b",
			surface2: "#0d1a11",
			border: "#1b3323",
			muted: "#7fae8c",
			text: "#dcffe5",
		},
	},
	{
		id: "solarized-lagoon",
		name: "Solarized Lagoon",
		tagline: "Deep sea teal, the classic Solarized",
		scheme: "dark",
		tokens: {
			red: "#34b3a9",
			redHot: "#5ad3c8",
			redRgb: "52 179 169",
			onRed: "#00171d",
			bg: "#002b36",
			surface: "#073642",
			surface2: "#0c4250",
			border: "#1f5563",
			muted: "#9db0b3",
			text: "#fdf6e3",
		},
	},
	{
		id: "tokyo-night",
		name: "Tokyo Night",
		tagline: "City lights in midnight blue",
		scheme: "dark",
		tokens: {
			red: "#7aa2f7",
			redHot: "#a4c0ff",
			redRgb: "122 162 247",
			onRed: "#16161e",
			bg: "#16161e",
			surface: "#1a1b26",
			surface2: "#24283b",
			border: "#343a55",
			muted: "#a0a9cf",
			text: "#dbe1fb",
		},
	},
	{
		id: "dracula",
		name: "Dracula",
		tagline: "The famous one: pink fangs on slate",
		scheme: "dark",
		tokens: {
			red: "#ff79c6",
			redHot: "#ffa3d8",
			redRgb: "255 121 198",
			onRed: "#21222c",
			bg: "#21222c",
			surface: "#282a36",
			surface2: "#343746",
			border: "#4d5068",
			muted: "#b0b7d3",
			text: "#f8f8f2",
		},
	},
	{
		id: "synthwave-84",
		name: "Synthwave '84",
		tagline: "Hot magenta and an 80s purple dusk",
		scheme: "dark",
		tokens: {
			red: "#ff4fd0",
			redHot: "#ff8be2",
			redRgb: "255 79 208",
			onRed: "#1b0f24",
			bg: "#171520",
			surface: "#241b2f",
			surface2: "#2f2440",
			border: "#4a3a66",
			muted: "#b8add0",
			text: "#ffffff",
		},
	},
	{
		id: "mocha-roast",
		name: "Mocha Roast",
		tagline: "Espresso, cocoa and caramel",
		scheme: "dark",
		tokens: {
			red: "#c98f5c",
			redHot: "#e6b283",
			redRgb: "201 143 92",
			onRed: "#1a110b",
			bg: "#17100c",
			surface: "#211813",
			surface2: "#2c211a",
			border: "#46362b",
			muted: "#b8a08e",
			text: "#f6ebe0",
		},
	},
	{
		id: "belteez-paper",
		name: "BelTeez Paper",
		tagline: "The signature red on warm paper",
		scheme: "light",
		tokens: {
			red: "#c8102e",
			redHot: "#e11d48",
			redRgb: "200 16 46",
			onRed: "#ffffff",
			bg: "#f6f2ef",
			surface: "#ffffff",
			surface2: "#efe9e5",
			border: "#d9cec8",
			muted: "#6b5b62",
			text: "#1f1519",
		},
	},
	{
		id: "catppuccin-latte",
		name: "Catppuccin Latte",
		tagline: "Soft cream with a mauve accent",
		scheme: "light",
		tokens: {
			red: "#8839ef",
			redHot: "#7287fd",
			redRgb: "136 57 239",
			onRed: "#ffffff",
			bg: "#eff1f5",
			surface: "#e6e9ef",
			surface2: "#dce0e8",
			border: "#ccd0da",
			muted: "#5c5f77",
			text: "#4c4f69",
		},
	},
	{
		id: "solarized-light",
		name: "Solarized Light",
		tagline: "Warm cream with a clear blue",
		scheme: "light",
		tokens: {
			red: "#1f78b8",
			redHot: "#1a6aa6",
			redRgb: "31 120 184",
			onRed: "#ffffff",
			bg: "#fdf6e3",
			surface: "#fffbf0",
			surface2: "#eee8d5",
			border: "#d8d0b8",
			muted: "#52686f",
			text: "#073642",
		},
	},
	{
		id: "everforest-light",
		name: "Everforest Light",
		tagline: "Soft paper and leaf green",
		scheme: "light",
		tokens: {
			red: "#5b7a00",
			redHot: "#4e6a00",
			redRgb: "91 122 0",
			onRed: "#ffffff",
			bg: "#fdf6e3",
			surface: "#fffbef",
			surface2: "#efebd4",
			border: "#d8d3ba",
			muted: "#5c6a72",
			text: "#2f3b41",
		},
	},
	{
		id: "rose-pine-dawn",
		name: "Rosé Pine Dawn",
		tagline: "Dusty rose on morning linen",
		scheme: "light",
		tokens: {
			red: "#b4637a",
			redHot: "#a24f68",
			redRgb: "180 99 122",
			onRed: "#ffffff",
			bg: "#faf4ed",
			surface: "#fffaf3",
			surface2: "#f2e9e1",
			border: "#dfd5cf",
			muted: "#6b6685",
			text: "#3a3556",
		},
	},
];

export function isThemeId(value: unknown): value is ThemeId {
	return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

export function themeById(id: string): Theme {
	return THEMES.find((t) => t.id === id) ?? (THEMES[0] as Theme);
}

/** "#0e0a0d" → "14 10 13". */
function hexToRgb(hex: string): string {
	const n = Number.parseInt(hex.slice(1), 16);
	return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** The CSS custom properties a theme sets on the document root. */
export function themeVars(theme: Theme): Readonly<Record<string, string>> {
	const t = theme.tokens;
	return {
		"--color-red": t.red,
		"--color-red-hot": t.redHot,
		"--color-red-rgb": t.redRgb,
		"--color-on-red": t.onRed,
		"--color-bg": t.bg,
		"--color-surface": t.surface,
		"--color-surface-2": t.surface2,
		"--color-border": t.border,
		"--color-muted": t.muted,
		"--color-text": t.text,
		"--color-glow": `rgb(${t.redRgb} / 0.42)`,
		"--color-glass": `rgb(${hexToRgb(t.surface)} / 0.72)`,
		// Light themes turn Tailwind's white into the text colour (see the header).
		"--color-white": theme.scheme === "light" ? t.text : "#ffffff",
		"--color-inset": theme.scheme === "light" ? t.border : "#000000",
		"--color-inset-rgb": theme.scheme === "light" ? hexToRgb(t.border) : "0 0 0",
		"--color-done": theme.scheme === "light" ? "#23744a" : "#73c991",
		"color-scheme": theme.scheme,
	};
}
