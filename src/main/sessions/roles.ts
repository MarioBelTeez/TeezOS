import { readFileSync, writeFileSync } from "node:fs";

/**
 * Which role a TeezOS chat had, by session id. Claude's session files do not
 * say whether a chat was the Helper's, an Orchestrator worker or an
 * Orchestrator, so TeezOS notes it when the session reports its id. Past
 * sessions then hide the Helper's and the workers' (short jobs, picked up from
 * the Orchestrator chat), and reopen an Orchestrator's as an Orchestrator.
 * Sessions from before this record existed have no entry and list as usual.
 */

export type SessionRole = "lead" | "helper" | "worker";

const ROLES: ReadonlySet<string> = new Set(["lead", "helper", "worker"]);

export class SessionRoles {
	readonly #file: string;
	readonly #cap: number;
	readonly #roles = new Map<string, SessionRole>();

	constructor(file: string, cap = 2000) {
		this.#file = file;
		this.#cap = cap;
		try {
			const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
			if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
				for (const [id, role] of Object.entries(raw)) if (typeof role === "string" && ROLES.has(role)) this.#roles.set(id, role as SessionRole);
			}
		} catch {
			// Missing or unreadable: start empty; the next record writes a fresh file.
		}
	}

	get(sessionId: string): SessionRole | undefined {
		return this.#roles.get(sessionId);
	}

	record(sessionId: string, role: SessionRole): void {
		if (this.#roles.get(sessionId) === role) return;
		// Re-inserted at the end, so the oldest entries are the ones dropped past the cap.
		this.#roles.delete(sessionId);
		this.#roles.set(sessionId, role);
		while (this.#roles.size > this.#cap) {
			const oldest = this.#roles.keys().next().value;
			if (oldest === undefined) break;
			this.#roles.delete(oldest);
		}
		try {
			writeFileSync(this.#file, JSON.stringify(Object.fromEntries(this.#roles)));
		} catch {
			// Not written this time: the session simply lists as an ordinary one.
		}
	}
}

/** Past sessions without the Helper's and workers'; an Orchestrator's carries `role: "lead"`. */
export function withRoles<T extends { readonly id: string }>(sessions: readonly T[], roleOf: (id: string) => SessionRole | undefined): (T & { readonly role?: "lead" })[] {
	const out: (T & { readonly role?: "lead" })[] = [];
	for (const session of sessions) {
		const role = roleOf(session.id);
		if (role === "helper" || role === "worker") continue;
		out.push(role === "lead" ? { ...session, role } : session);
	}
	return out;
}
