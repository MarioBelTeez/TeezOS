import { startupAnimationInfo, type StartupRequest } from "../../shared/startup-experience.ts";
import { composeSound } from "./compose.ts";
import { QUALITY, type QualityTier } from "./quality.ts";
import { loadAnimation } from "./registry.ts";

/**
 * Development only: draws any moment of an animation on request, for looking
 * at single frames and for making the thumbnails (scripts/startup-lab.mjs).
 */

type Lab = {
	readonly duration: number;
	/** The moment as a PNG or JPEG data URL. */
	frame(t: number, type?: string, quality?: number): string;
	/** Milliseconds it took to build the picture, and takes to read the sound. */
	readonly prepared: number;
	sounded(): Promise<number>;
	/** Milliseconds this moment takes to draw, the graphics card included. */
	cost(t: number): number;
	/** The sound as 16-bit stereo WAV, in base64. */
	wav(): Promise<string>;
	dispose(): void;
};

declare global {
	interface Window {
		__startupLab?: Lab;
		__startupLabError?: string;
	}
}

function wavOf(buffer: AudioBuffer): string {
	const channels = [buffer.getChannelData(0), buffer.getChannelData(1)] as const;
	const view = new DataView(new ArrayBuffer(44 + buffer.length * 4));
	const text = (offset: number, value: string): void => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
	text(0, "RIFF");
	view.setUint32(4, 36 + buffer.length * 4, true);
	text(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 2, true);
	view.setUint32(24, buffer.sampleRate, true);
	view.setUint32(28, buffer.sampleRate * 4, true);
	view.setUint16(32, 4, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, buffer.length * 4, true);
	for (let i = 0; i < buffer.length; i++) channels.forEach((c, k) => view.setInt16(44 + i * 4 + k * 2, Math.max(-1, Math.min(1, c[i]!)) * 32767, true));
	const bytes = new Uint8Array(view.buffer);
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

export async function openLab(canvas: HTMLCanvasElement, request: StartupRequest): Promise<void> {
	try {
		const query = new URLSearchParams(location.search);
		const tier = (query.get("tier") ?? "high") as QualityTier;
		const animation = await loadAnimation(request.animation);
		const start = performance.now();
		const scene = animation.createScene({ canvas, quality: QUALITY[tier] ?? QUALITY.high, background: request.background });
		scene.resize(innerWidth, innerHeight, Number(query.get("ratio") ?? devicePixelRatio));
		await scene.prepare();
		scene.draw(0);
		const prepared = performance.now() - start;
		window.__startupLab = {
			prepared,
			sounded: async () => {
				const from = performance.now();
				const text = atob(animation.sound.slice(animation.sound.indexOf(",") + 1));
				await new OfflineAudioContext(2, 1, 48_000).decodeAudioData(Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer);
				return performance.now() - from;
			},
			duration: startupAnimationInfo(request.animation).duration,
			frame: (t, type = "image/png", quality = 0.92) => {
				scene.draw(t);
				return canvas.toDataURL(type, quality);
			},
			cost: (t) => {
				const gl = canvas.getContext("webgl2")!;
				const start = performance.now();
				scene.draw(t);
				// Reading a pixel back waits for the card to finish.
				gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
				return performance.now() - start;
			},
			wav: async () => wavOf(await composeSound(request.animation)),
			dispose: () => scene.dispose(),
		};
	} catch (error) {
		window.__startupLabError = error instanceof Error ? (error.stack ?? error.message) : String(error);
	}
}
