/** Mochi's drawings, made for TeezOS with an image model, then cut out and given the real logo and a sticker edge. Inline: the page may fetch nothing. */
import dive from "./dive.webp?inline";
import focus from "./focus.webp?inline";
import heart from "./heart.webp?inline";
import jump from "./jump.webp?inline";
import lean from "./lean.webp?inline";
import peek from "./peek.webp?inline";
import phew from "./phew.webp?inline";
import present from "./present.webp?inline";
import push from "./push.webp?inline";
import shock from "./shock.webp?inline";
import wave from "./wave.webp?inline";
import wink from "./wink.webp?inline";
import focusFace from "./focus-face.webp?inline";
import peekFaces from "./peek-faces.webp?inline";
import type { PoseId } from "../poses.ts";

export const DRAWINGS: Readonly<Record<PoseId, string>> = { peek, jump, wave, wink, present, shock, dive, phew, focus, push, lean, heart };
/** Other faces for the same drawing, side by side. */
export const FACES: Readonly<Partial<Record<PoseId, string>>> = { peek: peekFaces, focus: focusFace };
