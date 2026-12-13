import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { SessionRoles, withRoles } from "./roles.ts";

const temp = (): string => join(mkdtempSync(join(tmpdir(), "roles-")), "session-roles.json");
const s = (id: string): { id: string; title: string } => ({ id, title: id });

describe("withRoles", () => {
	test("Helper and worker sessions are left out; Orchestrator ones are tagged; the rest pass unchanged", () => {
		const roles: Record<string, "lead" | "helper" | "worker"> = { h: "helper", w: "worker", l: "lead" };
		expect(withRoles([s("a"), s("h"), s("w"), s("l")], (id) => roles[id])).toEqual([s("a"), { ...s("l"), role: "lead" }]);
	});
});

describe("SessionRoles", () => {
	test("remembers a role across restarts", () => {
		const file = temp();
		new SessionRoles(file).record("abc", "lead");
		expect(new SessionRoles(file).get("abc")).toBe("lead");
		expect(new SessionRoles(file).get("other")).toBeUndefined();
	});

	test("a missing or broken file reads as empty, and is replaced on the next record", () => {
		const file = temp();
		expect(new SessionRoles(file).get("x")).toBeUndefined();
		writeFileSync(file, "{not json");
		const roles = new SessionRoles(file);
		expect(roles.get("x")).toBeUndefined();
		roles.record("x", "helper");
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ x: "helper" });
	});

	test("keeps only the newest entries past the cap", () => {
		const file = temp();
		const roles = new SessionRoles(file, 2);
		roles.record("one", "worker");
		roles.record("two", "worker");
		roles.record("three", "lead");
		expect([roles.get("one"), roles.get("two"), roles.get("three")]).toEqual([undefined, "worker", "lead"]);
	});
});
