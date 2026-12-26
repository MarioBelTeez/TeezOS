import { describe, expect, test } from "vitest";
import { nextLeads, useAgentLeads } from "./agent-leads.ts";

const link = { "chat:w": "chat:lead" };

describe("nextLeads", () => {
	test("links each worker's root to its orchestrator's", () => {
		expect(nextLeads({}, { lead: {}, w: { leadChatId: "lead" }, other: {} })).toEqual(link);
	});
	test("the same object when nothing changed, so nothing renders", () => {
		expect(nextLeads(link, { lead: {}, w: { leadChatId: "lead" }, another: {} })).toBe(link);
	});
	test("a closed worker keeps its orchestrator while that one is open", () => {
		expect(nextLeads(link, { lead: {} })).toBe(link);
		expect(nextLeads(link, {})).toEqual({});
	});
	test("a worker let go stands on its own; one handed over follows its new orchestrator", () => {
		expect(nextLeads(link, { w: {} })).toEqual({});
		expect(nextLeads(link, { lead: {}, w: {} })).toEqual({});
		expect(nextLeads(link, { next: {}, w: { leadChatId: "next" } })).toEqual({ "chat:w": "chat:next" });
	});
	test("the store only changes when a link does", () => {
		let changes = 0;
		const stop = useAgentLeads.subscribe(() => (changes += 1));
		useAgentLeads.getState().update({ lead: {}, w: { leadChatId: "lead" } });
		useAgentLeads.getState().update({ lead: {}, w: { leadChatId: "lead" }, more: {} });
		stop();
		expect(useAgentLeads.getState().leadOf).toEqual(link);
		expect(changes).toBe(1);
	});
});
