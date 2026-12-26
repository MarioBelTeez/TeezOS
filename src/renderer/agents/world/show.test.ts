import { describe, expect, it } from "vitest";
import { ATLAS } from "./atlas.ts";
import { eventsBetween } from "./events.ts";
import type { Member } from "./members.ts";
import { randomFrom } from "./motion.ts";
import { Show } from "./show.ts";
import type { AgentNode } from "../tree.ts";

function member(id: string, changes: Partial<AgentNode> = {}): Member {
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
