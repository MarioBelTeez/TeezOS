import { formatElapsed } from "../agents/AgentCard.tsx";

/**
 * How long a turn took, for the line under it: "8.4s", then "4m 48s" and
 * "2h 05m" as the Agents view writes them. Tenths are cut, not rounded, so
 * 59.99 seconds does not read "60.0s".
 */
export function turnDuration(ms: number): string {
	return ms < 60_000 ? `${(Math.floor(ms / 100) / 10).toFixed(1)}s` : formatElapsed(ms);
}
