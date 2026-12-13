/**
 * TeezAI's mark: the logo's T and its pixel cluster, without the hexagon
 * frame. Drawn in the logo's own coordinates (1024 grid) and filled with
 * currentColor, so it takes the colour of wherever it sits like the lucide
 * icons around it. The cluster's dark centre pixel is left out: at icon size
 * the gap reads as that pixel.
 */
/** strokeWidth is accepted (the icon slots pass it to every icon) and ignored: the mark is filled. */
export function TeezIcon({ size = 16, className = "", title }: { readonly size?: number; readonly strokeWidth?: number; readonly className?: string; readonly title?: string }): React.JSX.Element {
	return (
		<svg
			width={size}
			height={size}
			viewBox="173 42 880 880"
			fill="currentColor"
			className={className}
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title}
		>
			{title ? <title>{title}</title> : null}
			<path d="M262 312H745V470H590V872L500 917L410 872V470H262Z" />
			<rect x="742" y="80" width="80" height="80" />
			<rect x="662" y="160" width="80" height="80" />
			<rect x="822" y="160" width="80" height="80" />
			<rect x="742" y="240" width="80" height="80" />
			<rect x="822" y="320" width="80" height="80" />
			<rect x="900" y="48" width="64" height="64" />
		</svg>
	);
}
