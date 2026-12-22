import { describe, expect, test } from "vitest";
import { downsample, encodeWav, EnergyVad, levelDb, type VadEvent } from "./vad.ts";

/** Feeds `ms` of frames at `db`, 20 ms apart, from `t`; returns the events and the new time. */
function feed(vad: EnergyVad, db: number, ms: number, t: number): { events: VadEvent[]; t: number } {
	const events: VadEvent[] = [];
	for (let at = t; at < t + ms; at += 20) {
		const e = vad.push(db, at);
		if (e) events.push(e);
	}
	return { events, t: t + ms };
}

describe("EnergyVad", () => {
	test("speech after quiet starts, and a long enough pause ends it", () => {
		const vad = new EnergyVad();
		let t = 0;
		({ t } = feed(vad, -65, 1000, t));
		const loud = feed(vad, -25, 1500, t);
		t = loud.t;
		expect(loud.events).toEqual([{ kind: "start", at: 1000 }]);
		// A breath (300 ms) does not end it.
		const breath = feed(vad, -65, 300, t);
		t = breath.t;
		expect(breath.events).toEqual([]);
		({ t } = feed(vad, -25, 400, t));
		const end = feed(vad, -65, 1200, t);
		expect(end.events).toHaveLength(1);
		expect(end.events[0]).toMatchObject({ kind: "end" });
		expect(vad.speaking).toBe(false);
	});

	test("a click is not speech", () => {
		const vad = new EnergyVad();
		let t = 0;
		({ t } = feed(vad, -65, 500, t));
		expect(feed(vad, -20, 100, t).events).toEqual([]);
	});

	test("the bar rises with the room's noise", () => {
		const vad = new EnergyVad();
		feed(vad, -40, 4000, 0);
		expect(vad.threshold()).toBeGreaterThan(-35);
		// The old "loud" is now the room.
		expect(feed(vad, -40, 1000, 4000).events).toEqual([]);
	});

	test("while TeezOS speaks: the start is ignored and barge-in needs longer speech", () => {
		const vad = new EnergyVad();
		let t = 0;
		({ t } = feed(vad, -65, 1000, t));
		vad.setPlayback(true, t);
		// Echo of its own first words, loud, within the grace period.
		expect(feed(vad, -20, 280, t).events).toEqual([]);
		t += 280;
		({ t } = feed(vad, -65, 200, t));
		// 200 ms of you is not enough while it speaks…
		expect(feed(vad, -20, 200, t).events).toEqual([]);
		t += 200;
		({ t } = feed(vad, -65, 200, t));
		// …400 ms is.
		expect(feed(vad, -20, 400, t).events.map((e) => e.kind)).toEqual(["start"]);
	});

	test("an utterance is cut at the maximum length", () => {
		const vad = new EnergyVad({ maxUtteranceMs: 2000 });
		feed(vad, -65, 500, 0);
		const events = feed(vad, -20, 3000, 500).events;
		expect(events.map((e) => e.kind).slice(0, 2)).toEqual(["start", "end"]);
		expect(events[1]).toMatchObject({ kind: "end", durationMs: 2000 });
	});
});

describe("audio helpers", () => {
	test("levelDb", () => {
		expect(levelDb(new Float32Array(10))).toBe(-100);
		expect(Math.round(levelDb(new Float32Array(10).fill(1)))).toBe(0);
		expect(Math.round(levelDb(new Float32Array(10).fill(0.1)))).toBe(-20);
	});

	test("downsample 48k → 16k keeps a third of the samples", () => {
		expect(downsample(new Float32Array(4800), 48000, 16000)).toHaveLength(1600);
	});

	test("encodeWav writes a 16-bit mono header", () => {
		const wav = encodeWav(new Float32Array([0, 1, -1]), 16000);
		const view = new DataView(wav.buffer);
		expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
		expect(view.getUint32(24, true)).toBe(16000);
		expect(view.getUint32(40, true)).toBe(6);
		expect(view.getInt16(46, true)).toBe(0x7fff);
		expect(view.getInt16(48, true)).toBe(-0x8000);
	});
});
