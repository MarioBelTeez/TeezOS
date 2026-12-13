import type { UsageAgent } from "./usage-rails.ts";

/**
 * A small one-colour mark per AI for the usage panel, drawn in `currentColor`
 * so it takes the theme. Simple shapes of our own rather than the official
 * logos: the public repo carries no third-party brand art.
 */
export function AgentMark({ agent, size = 14 }: { readonly agent: UsageAgent; readonly size?: number }): React.JSX.Element {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			{agent === "claude" ? (
				// A radiating asterisk.
				<path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" />
			) : agent === "agy" ? (
				// A four-point star.
				<path d="M8 1.5C8.6 5.6 10.4 7.4 14.5 8 10.4 8.6 8.6 10.4 8 14.5 7.4 10.4 5.6 8.6 1.5 8 5.6 7.4 7.4 5.6 8 1.5Z" fill="currentColor" stroke="none" />
			) : (
				// A hexagon with a dot.
				<>
					<path d="M8 1.5l5.6 3.25v6.5L8 14.5l-5.6-3.25v-6.5Z" />
					<circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
				</>
			)}
		</svg>
	);
}
