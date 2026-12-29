import { LOGO_FACETS, LOGO_OUTLINE, LOGO_SILHOUETTES } from "./logo-data.ts";

/**
 * The logo, still, on the app's background: for reduced motion, for a
 * computer that cannot draw the animation, and while the app loads after a
 * skip. Plain SVG, no graphics card needed.
 */

type Rgb = readonly number[];
const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v)).join(" ")})`;

export function logoSvg(): string {
	const outline = LOGO_SILHOUETTES.map((s) => `<path d="M${s.points.map((p) => p.join(" ")).join("L")}Z"/>`).join("");
	const gradients: string[] = [];
	const faces = LOGO_FACETS.map((facet, index) => {
		const corners = facet.points;
		// The gradient runs between the two corners whose colours differ most.
		let from = 0;
		let to = 0;
		let most = -1;
		corners.forEach((_, i) =>
			corners.forEach((__, j) => {
				const difference = facet.colors[i]!.reduce((sum, v, k) => sum + Math.abs(v - facet.colors[j]![k]!), 0);
				if (difference > most) [from, to, most] = [i, j, difference];
			}),
		);
		const [x1, y1] = corners[from]!;
		const [x2, y2] = corners[to]!;
		gradients.push(
			`<linearGradient id="g${index}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop stop-color="${css(facet.colors[from]!)}"/><stop offset="1" stop-color="${css(facet.colors[to]!)}"/></linearGradient>`,
		);
		// A hairline in its own colour closes the seams between neighbours.
		return `<path d="M${corners.map((p) => `${p[0]} ${p[1]}`).join("L")}Z" fill="url(#g${index})" stroke="url(#g${index})" stroke-width="0.6"/>`;
	}).join("");
	const dark = css(LOGO_OUTLINE.color);
	return `<svg viewBox="0 0 1024 1024" role="img" aria-label="TeezOS" xmlns="http://www.w3.org/2000/svg"><defs>${gradients.join("")}</defs><g fill="${dark}" stroke="${dark}" stroke-width="${LOGO_OUTLINE.width * 2}" stroke-linejoin="round">${outline}</g>${faces}</svg>`;
}

/** Fades the still logo in over whatever is there. */
export function showStill(host: HTMLElement, background: string, fadeMs: number): void {
	if (host.childElementCount > 0) return;
	host.style.background = background;
	host.innerHTML = logoSvg();
	host.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeMs, easing: "ease-out", fill: "both" });
}
