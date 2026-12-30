import { useEffect, useState } from "react";
import { Dithering, DotGrid, PaperTexture, type DitheringProps, type DotGridProps, type PaperTextureProps } from "@paper-design/shaders-react";
import { DEFAULT_THEME_ID, themeById } from "../../shared/themes.ts";
import { useSettings } from "../state/settings.ts";

/**
 * Lazy-loadable WebGL2 shaders (`@paper-design/shaders-react`) bound to the
 * active TeezOS theme tokens (`--color-bg`, `--color-red`, `--color-surface`).
 *
 * Guardrails baked in:
 * 1. Pass `active={false}` once a startup intro or transition finishes — the
 *    WebGL canvas unmounts completely so idle GPU usage returns to 0%.
 * 2. Automatically freezes motion (`speed={0}`) when the OS or user prefers
 *    reduced motion.
 * 3. Colours always come from the active TeezOS theme unless explicitly
 *    overridden.
 */

function useReducedMotion(): boolean {
	const [reduced, setReduced] = useState<boolean>(() =>
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(prefers-reduced-motion: reduce)").matches
			: false,
	);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
		const onChange = (): void => setReduced(mq.matches);
		mq.addEventListener("change", onChange);
		return () => mq.removeEventListener("change", onChange);
	}, []);
	return reduced;
}

function useActiveThemeTokens() {
	const themeId = useSettings((s) => s.settings?.layout.theme ?? DEFAULT_THEME_ID);
	return themeById(themeId).tokens;
}

/**
 * Animated (or static) 2-colour Bayer / halftone dither field in the active
 * theme's `--color-bg` and `--color-red`. Great for 0.3–0.6s startup wipes.
 */
export function ThemeDither({
	active = true,
	shape = "warp",
	type = "4x4",
	size = 2,
	speed = 0.8,
	colorBack,
	colorFront,
	...rest
}: DitheringProps & { readonly active?: boolean }): React.JSX.Element | null {
	const tokens = useActiveThemeTokens();
	const reduced = useReducedMotion();
	if (!active) return null;
	return (
		<Dithering
			colorBack={colorBack ?? tokens.bg}
			colorFront={colorFront ?? tokens.red}
			shape={shape}
			type={type}
			size={size}
			speed={reduced ? 0 : speed}
			{...rest}
		/>
	);
}

/**
 * Sharp geometric dot/diamond/square halftone matrix in the active theme's
 * palette (static shader, zero per-frame animation loop).
 */
export function ThemeDotGrid({
	active = true,
	shape = "diamond",
	size = 2,
	gapX = 14,
	gapY = 14,
	colorBack,
	colorFill,
	...rest
}: DotGridProps & { readonly active?: boolean }): React.JSX.Element | null {
	const tokens = useActiveThemeTokens();
	if (!active) return null;
	return (
		<DotGrid
			colorBack={colorBack ?? tokens.bg}
			colorFill={colorFill ?? tokens.red}
			shape={shape}
			size={size}
			gapX={gapX}
			gapY={gapY}
			{...rest}
		/>
	);
}

/**
 * Tactile layered paper/cardstock surface grain matched to the active theme.
 */
export function ThemePaperGrain({
	active = true,
	colorBack,
	colorPaper,
	colorShadow,
	...rest
}: PaperTextureProps & { readonly active?: boolean }): React.JSX.Element | null {
	const tokens = useActiveThemeTokens();
	if (!active) return null;
	return (
		<PaperTexture
			colorBack={colorBack ?? tokens.bg}
			colorPaper={colorPaper ?? tokens.surface}
			colorShadow={colorShadow ?? tokens.border}
			{...rest}
		/>
	);
}
