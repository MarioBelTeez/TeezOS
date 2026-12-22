import { speaker } from "./speaker.ts";

/**
 * Kokoro, the local voice: a worker that turns a sentence into 24 kHz PCM on
 * this computer. Loaded only when Kokoro is the engine and its model has been
 * downloaded; the worker (and its WebAssembly) is never started otherwise.
 */

type Reply =
	| { readonly type: "loaded" }
	| { readonly type: "audio"; readonly id: number; readonly audio: Float32Array; readonly sampleRate: number }
	| { readonly type: "error"; readonly id: number; readonly message: string };

let worker: Worker | null = null;
let loading: Promise<void> | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (value: { audio: Float32Array; sampleRate: number }) => void; reject: (error: Error) => void }>();

function start(): Worker {
	const w = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
	w.onmessage = (event: MessageEvent<Reply>) => {
		const reply = event.data;
		if (reply.type === "audio") {
			waiting.get(reply.id)?.resolve({ audio: reply.audio, sampleRate: reply.sampleRate });
			waiting.delete(reply.id);
		} else if (reply.type === "error" && reply.id >= 0) {
			waiting.get(reply.id)?.reject(new Error(reply.message));
			waiting.delete(reply.id);
		}
	};
	return w;
}

/** Starts the worker and loads the model (a few seconds the first time); the speaker can then use Kokoro. */
export function loadKokoro(variant: "gpu" | "cpu"): Promise<void> {
	loading ??= new Promise<void>((resolve, reject) => {
		worker ??= start();
		const w = worker;
		const onReply = (event: MessageEvent<Reply>): void => {
			if (event.data.type === "loaded") {
				w.removeEventListener("message", onReply);
				speaker.setLocalSynth(
					(text, voice, rate) =>
						new Promise((done, fail) => {
							const id = nextId++;
							waiting.set(id, { resolve: done, reject: fail });
							w.postMessage({ type: "speak", id, text, voice, speed: rate });
						}),
				);
				resolve();
			} else if (event.data.type === "error" && event.data.id === -1) {
				w.removeEventListener("message", onReply);
				reject(new Error(event.data.message));
			}
		};
		w.addEventListener("message", onReply);
		w.postMessage({ type: "load", variant });
	}).catch((error: unknown) => {
		loading = null;
		throw error;
	});
	return loading;
}

/** Frees the model's memory (the engine was changed, or the model removed). */
export function unloadKokoro(): void {
	worker?.terminate();
	worker = null;
	loading = null;
	speaker.setLocalSynth(null);
	for (const pending of waiting.values()) pending.reject(new Error("The local voice was stopped."));
	waiting.clear();
}
