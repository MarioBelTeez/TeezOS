import { describe, expect, it } from "vitest";
import { memoryStorage } from "./draft.ts";
import {
	DICTATION_IDLE,
	dictationAutoSend,
	dictationReducer,
	HOLD_HINT,
	joinDictation,
	MIC_READY,
	micErrorMessage,
	pickRecordingType,
	setDictationAutoSend,
	type DictationAction,
	type DictationState,
} from "./voice.ts";

const run = (actions: DictationAction[], from: DictationState = DICTATION_IDLE): DictationState => actions.reduce(dictationReducer, from);

describe("pickRecordingType", () => {
	it("asks iOS Safari for MP4 and Chrome for WebM Opus", () => {
		expect(pickRecordingType((t) => t === "audio/mp4")).toBe("audio/mp4");
		expect(pickRecordingType((t) => t.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
		expect(pickRecordingType((t) => t === "audio/ogg;codecs=opus")).toBe("audio/ogg;codecs=opus");
	});

	it("lets an older recorder choose, and gives up when nothing Whisper reads is supported", () => {
		expect(pickRecordingType(undefined)).toBe("");
		expect(pickRecordingType(() => false)).toBeNull();
	});
});

describe("micErrorMessage", () => {
	const named = (name: string) => Object.assign(new Error("x"), { name });
	it("says where to turn the microphone back on when it was refused", () => {
		expect(micErrorMessage(named("NotAllowedError"))).toMatch(/Microphone access is off.*Settings/);
		expect(micErrorMessage({ name: "SecurityError" })).toMatch(/Microphone access is off/);
	});
	it("names a missing or busy microphone", () => {
		expect(micErrorMessage(named("NotFoundError"))).toBe("No microphone was found.");
		expect(micErrorMessage(named("NotReadableError"))).toMatch(/busy/);
		expect(micErrorMessage(new Error("boom"))).toMatch(/boom/);
	});
});

describe("joinDictation", () => {
	it("adds the heard text after what is typed, one space between", () => {
		expect(joinDictation("", " Fix the build. ")).toBe("Fix the build.");
		expect(joinDictation("Then", "push it")).toBe("Then push it");
		expect(joinDictation("Done.  \n", "Next one")).toBe("Done. Next one");
		expect(joinDictation("keep", "   ")).toBe("keep");
	});
});

describe("dictationReducer", () => {
	it("goes press, recording, text, idle", () => {
		expect(run([{ type: "press" }]).phase).toBe("starting");
		expect(run([{ type: "press" }, { type: "started" }]).phase).toBe("recording");
		expect(run([{ type: "press" }, { type: "started" }, { type: "transcribing" }]).phase).toBe("transcribing");
		expect(run([{ type: "press" }, { type: "started" }, { type: "transcribing" }, { type: "done" }])).toEqual(DICTATION_IDLE);
	});

	it("ignores a second press while recording or reading", () => {
		const recording = run([{ type: "press" }, { type: "started" }]);
		expect(dictationReducer(recording, { type: "press" })).toBe(recording);
		const reading = dictationReducer(recording, { type: "transcribing" });
		expect(dictationReducer(reading, { type: "press" })).toBe(reading);
	});

	it("explains a tap, a release during the permission prompt, and a failure, and clears it on the next press", () => {
		expect(run([{ type: "press" }, { type: "started" }, { type: "too-short" }])).toEqual({ phase: "idle", error: null, hint: HOLD_HINT });
		expect(run([{ type: "press" }, { type: "released-early" }])).toEqual({ phase: "idle", error: null, hint: MIC_READY });
		const failed = run([{ type: "press" }, { type: "failed", error: "No Groq key" }]);
		expect(failed).toEqual({ phase: "idle", error: "No Groq key", hint: null });
		expect(dictationReducer(failed, { type: "press" })).toEqual({ phase: "starting", error: null, hint: null });
	});
});

describe("Send after dictation", () => {
	it("is off until turned on, and remembered", () => {
		const storage = memoryStorage();
		expect(dictationAutoSend(storage)).toBe(false);
		setDictationAutoSend(storage, true);
		expect(dictationAutoSend(storage)).toBe(true);
		setDictationAutoSend(storage, false);
		expect(dictationAutoSend(storage)).toBe(false);
	});
});
