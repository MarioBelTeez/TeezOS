import { describe, expect, it } from "vitest";
import { DEFAULT_CHARACTERS } from "../../../shared/agent-characters.ts";
import { castFor } from "./cast.ts";
import { ATLAS } from "./atlas.ts";
import { eventsBetween, isDelegation } from "./events.ts";
import type { Member } from "./members.ts";
import { randomFrom } from "./motion.ts";
import { Show } from "./show.ts";
import type { AgentNode } from "../tree.ts";

function member(id: string, changes: Partial<Member["node"]> = {}): Member {
	const leads = id === "root";
	const parentId = leads ? null : "root";
	const node: AgentNode = {
		id, parentId, kind: leads ? "chat" : "subagent", title: id, model: "opus", current: "",
		startedAt: 100, endedAt: null, status: "running", steps: [], ...changes,
	};
	return { id, parentId, leads, node, title: id };
}

const root = member("root");
const worker = member("a");
const done = member("a", { status: "done", endedAt: 150 });
const fresh = () => false;

describe("events between looks", () => {
	it("does not replay a worker returning to view", () => {
		expect(eventsBetween([root], [root, worker], () => true)).toEqual([{ type: "agent.spawned", id: "a" }]);
		expect(eventsBetween([worker], [], fresh)).toEqual([{ type: "agent.removed", id: "a" }]);
	});

	it("merges a burst of steps and sends the picture only once", () => {
		const steps = ["Agent: check", "says: ready", "Write: icon.svg", "Read: file"].map((text, seq) => ({ text, seq, at: 120 }));
		const after = [root, member("a", { ...done.node, steps })];
		expect(eventsBetween([root, worker], after, fresh)).toEqual([
			{ type: "agent.progress", id: "a", tools: 2, says: true },
			{ type: "agent.completed", id: "a" },
			{ type: "agent.message_sent", from: "a", to: "root", parcel: "picture" },
			{ type: "orchestrator.synthesizing", id: "root", from: ["a"] },
		]);
		expect(eventsBetween(after, after, fresh)).toEqual([]);
	});

	it("waits for the last worker and keeps failures out of synthesis", () => {
		const b = member("b");
		const before = [root, done, b];
		expect(eventsBetween([root, worker, b], before, fresh).map((event) => event.type)).toEqual(["agent.completed", "agent.message_sent"]);
		const after = [root, done, member("b", { status: "failed", endedAt: 200 })];
		expect(eventsBetween(before, after, fresh)).toMatchObject([
			{ type: "agent.failed" }, { parcel: "failure" }, { type: "orchestrator.synthesizing", from: ["a"] },
		]);
		expect(eventsBetween(after, [member("root", { status: "done", endedAt: 300 }), ...after.slice(1)], fresh).at(-1)?.type).toBe("workflow.completed");
	});
});

it("treats starting a Codex run as handing work over", () => {
	expect(isDelegation({ text: "Codex: Review the change", seq: 0, at: 1 })).toBe(true);
	expect(isDelegation({ text: "Bash: codex exec", seq: 0, at: 1 })).toBe(false);
});

it("draws a Codex run whose model is not known yet as Codex, not as an unknown model", () => {
	const show = new Show(ATLAS, randomFrom(9));
	const spots = new Map([["root", { x: 160, y: 90 }], ["a", { x: 40, y: 90 }]]);
	show.update([root, member("a", { kind: "codex", model: "" })], new Set(), [], spots, 0, 100);
	expect(show.actors.get("a")?.cast).toBe("sprocket");
	show.update([root, member("a", { kind: "codex", model: "gpt-6.3-astra" })], new Set(), [], spots, 10, 110);
	expect(show.actors.get("a")?.cast).toBe("astra");
});

function stage() {
	const show = new Show(ATLAS, randomFrom(9));
	const spots = new Map([["root", { x: 160, y: 90 }], ["a", { x: 40, y: 90 }]]);
	let before: readonly Member[] = [root];
	show.update(before, new Set(), [], spots, 0, 100);
	const update = (next: Member, now: number) => {
		const after = [root, next];
		show.update(after, new Set(), eventsBetween(before, after, fresh), spots, now, 100 + now);
		before = after;
	};
	return { show, update };
}

describe("a task on stage", () => {
	it.each([50, 600])("cancels at %i ms, before release or in flight", (at) => {
		const { show, update } = stage();
		update(worker, 0);
		show.step(at, at);
		update(member("a", { status: "cancelled", endedAt: 100 + at }), at);
		for (let t = at; t < 3000; t += 50) {
			show.step(t, 50);
			expect(show.packets).toHaveLength(0);
			expect(show.state("a", t)).toBe("idle");
		}
	});

	it("delivers a quick answer after the task and settles when hidden", () => {
		const { show, update } = stage();
		update(worker, 0);
		update(done, 50);
		const seen = new Set<string>();
		for (let t = 50; t <= 4000; t += 25) {
			show.step(t, 25);
			for (const packet of show.packets) seen.add(packet.parcel);
		}
		expect([...seen]).toEqual(["instruction", "text"]);
		expect(show.state("a", 4000)).toBe("idle");
		show.settle(4000);
		expect(show.waves).toHaveLength(0);
		expect(show.particles).toHaveLength(0);
	});

	it("drops an old result and pending synthesis on retry", () => {
		const { show, update } = stage();
		update(done, 0);
		update(member("a", { startedAt: 250 }), 150);
		for (let t = 150; t <= 5000; t += 50) {
			show.step(t, 50);
			expect(show.packets).toHaveLength(0);
			expect(show.waves).toHaveLength(0);
		}
		expect(show.state("a", 5000)).toBe("thinking");
		expect(show.state("root", 5000)).toBe("waiting");
	});

	it("uses a still instruction in reduced motion", () => {
		const { show, update } = stage();
		show.reduced = true;
		update(worker, 0);
		expect(show.notes[0]?.prop).toBe("instruction");
		expect(show.packets).toHaveLength(0);
		show.step(3000, 3000);
		expect(show.activity(3000)).toBe("still");
	});
});

it("uses a consistent model character, including inherited models", () => {
	const { show, update } = stage();
	for (const [model, cast] of [
		["Sonnet", "prism"], ["claude-sonnet-4-6", "prism"],
		["Haiku", "pip"], ["claude-haiku-4-5", "pip"],
		["Sol", "sprocket"], ["gpt-6.2-sol", "sprocket"],
		["Terra", "prism"], ["gpt-6.1-terra", "prism"],
		["Luna", "pip"], ["gpt-6-luna", "pip"],
		["gpt-6.3-astra", "astra"], ["opus", "ember"], ["Gemini", "prism"], ["codex", "sprocket"], ["inherit", "ember"], ["", "ember"], ["unknown", "pip"]] as const) {
		update(member("a", { model }), 0);
		expect(show.actors.get("a")?.cast).toBe(cast);
	}
	expect(show.actors.get("root")?.cast).toBe("orchestrator");
});

it("shows sleep only during sleep, prioritizes work and wakes on completion", () => {
	const { show, update } = stage();
	const pose = (activeTools: Record<string, string>, at: number) => {
		update(member("a", { activeTools }), at);
		show.settle(at);
		return show.poseOf(show.actors.get("a")!, at);
	};
	expect(pose({ a: "Sleep" }, 0)).toBe("rest");
	expect(pose({ a: "Sleep", b: "Bash" }, 20000)).toBe("work");
	expect(pose({}, 30000)).toBe("think");
	update(done, 31000);
	show.settle(31000);
	expect(show.dozes(show.actors.get("a")!, 60000)).toBe(false);
});

it("keeps approval, failure and cancellation distinct from ordinary idle and work", () => {
	const { show, update } = stage();
	update(worker, 0);
	const spots = new Map([["root", { x: 160, y: 90 }], ["a", { x: 40, y: 90 }]]);
	show.update([root, worker], new Set(["a"]), [], spots, 100, 200);
	show.settle(100);
	expect(show.state("a", 100)).toBe("waiting");
	expect(show.actors.get("a")?.asks).toBe(true);
	update(member("a", { status: "failed", endedAt: 200 }), 200);
	show.settle(200);
	expect(show.poseOf(show.actors.get("a")!, 200)).toBe("worry");
	update(member("a", { status: "cancelled", endedAt: 300 }), 300);
	show.settle(300);
	expect(show.poseOf(show.actors.get("a")!, 300)).toBe("idle");
});

it("assigns random characters per worker and keeps them across rerenders and stage changes", () => {
	const choices = { ...DEFAULT_CHARACTERS, opus: "random", sonnet: "astra" } as const;
	const ids = Array.from({ length: 30 }, (_, i) => "agent-" + i);
	const cast = ids.map(id => castFor("claude-opus-4", false, choices, id));
	expect(new Set(cast).size).toBeGreaterThan(1);
	expect(cast).not.toContain("orchestrator");
	expect(ids.map(id => castFor("opus", false, choices, id))).toEqual(cast);
	expect(castFor("claude-sonnet-4", false, choices, "a")).toBe("astra");
	expect(castFor("opus", true, choices, "a")).toBe("orchestrator");
});

it("applies changed settings to a live stage without replacing the leader or resetting the task", () => {
	const { show } = stage();
	const spots = new Map([["root", { x: 160, y: 90 }], ["a", { x: 40, y: 90 }]]);
	const team = [root, member("a", { model: "inherit" })];
	show.update(team, new Set(), [], spots, 0, 100, DEFAULT_CHARACTERS);
	expect(show.actors.get("a")?.cast).toBe("ember");
	show.update(team, new Set(), [], spots, 500, 600, { ...DEFAULT_CHARACTERS, opus: "prism" });
	expect(show.actors.get("a")?.cast).toBe("prism");
	expect(show.actors.get("root")?.cast).toBe("orchestrator");
	expect(show.state("a", 500)).toBe("thinking");
});
