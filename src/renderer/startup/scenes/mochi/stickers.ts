import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from "three";
import { GASP, HEAVE, HELLO, KNOCK, TADA, type Lettering } from "./letters.ts";

/**
 * Everything small around Mochi (hearts, stars, sweets, windows, speech),
 * drawn once with the canvas into one texture. `STICKERS` says where each is.
 */

/** x, y, width and height in the sheet's own units. */
type Cell = readonly [number, number, number, number];

export const SHEET_WIDTH = 2048;
export const SHEET_HEIGHT = 3072;

const small = (i: number): Cell => [(i % 8) * 256, Math.floor(i / 8) * 256, 256, 256];

export const STICKERS = {
	heart: small(0), star: small(1), sparkle: small(2), pixelHeart: small(3), cat: small(4), strawberry: small(5), cherries: small(6), cloud: small(7),
	bubble: small(8), loader: small(9), paper: small(10), ribbon: small(11), crown: small(12), bang: small(13), drop: small(14), miniWindow: small(15),
	note: small(16), puff: small(17), dot: small(18), ring: small(19), lavender: small(20), blueStar: small(21), glow: small(22), dash: small(23),
	pixels: small(24), burst: small(25), knock: small(26), flower: small(27), mint: small(28), shards: small(29), heartLine: small(30),
	circle: [0, 1024, 1024, 1024], inner: [1024, 1024, 1024, 1024],
	hello: [0, 2048, 1024, 512], tada: [1024, 2048, 1024, 512], window: [0, 2560, 768, 512], gasp: [768, 2560, 640, 512], heave: [1408, 2560, 640, 512],
} as const satisfies Record<string, Cell>;
export type StickerId = keyof typeof STICKERS;

type Pen = CanvasRenderingContext2D;

const INK = "#5a2150";
const WHITE = "#fffafd";
const PINK = "#ff8fc0";
const DEEP = "#ff5fa4";
const PEACH = "#ffd0b8";
const LAVENDER = "#c9b2ff";
const BLUE = "#a5dcff";
const VANILLA = "#fff6e4";
const YELLOW = "#ffd75e";

const TAU = Math.PI * 2;

const HEART = "M0 78C-34 50-84 18-84-24C-84-56-60-76-34-76C-18-76-6-68 0-54C6-68 18-76 34-76C60-76 84-56 84-24C84 18 34 50 0 78Z";

function star(points: number, outer: number, inner: number, round = 0): Path2D {
	const path = new Path2D();
	const corner = (i: number): [number, number] => {
		const r = i % 2 ? inner : outer, a = (i / points) * Math.PI - Math.PI / 2;
		return [Math.cos(a) * r, Math.sin(a) * r];
	};
	const count = points * 2;
	for (let i = 0; i < count; i++) {
		const [ax, ay] = corner(i), [bx, by] = corner(i + 1), [cx, cy] = corner(i + 2);
		if (i === 0) path.moveTo((ax + bx) / 2, (ay + by) / 2);
		if (round) path.arcTo(bx, by, (bx + cx) / 2, (by + cy) / 2, i % 2 ? round : round * 0.5);
		path.lineTo((bx + cx) / 2, (by + cy) / 2);
	}
	path.closePath();
	return path;
}

function blob(...circles: readonly (readonly [number, number, number])[]): Path2D {
	const path = new Path2D();
	for (const [x, y, r] of circles) {
		path.moveTo(x + r, y);
		path.arc(x, y, r, 0, TAU);
	}
	return path;
}

function box(x: number, y: number, w: number, h: number, r: number): Path2D {
	const path = new Path2D();
	path.roundRect(x, y, w, h, r);
	return path;
}

function down(pen: Pen, from: string, to: string, half = 84): CanvasGradient {
	const g = pen.createLinearGradient(0, -half, 0, half);
	g.addColorStop(0, from);
	g.addColorStop(1, to);
	return g;
}

/** A white sticker edge, an ink line, then the paint. */
function stick(pen: Pen, path: Path2D, paint: string | CanvasGradient, line = 7, edge = 12): void {
	pen.lineJoin = pen.lineCap = "round";
	pen.strokeStyle = WHITE;
	pen.lineWidth = (line + edge) * 2;
	pen.stroke(path);
	pen.strokeStyle = INK;
	pen.lineWidth = line * 2;
	pen.stroke(path);
	pen.fillStyle = paint;
	pen.fill(path);
}

/** The bright spot of something glossy. */
function shine(pen: Pen, x: number, y: number, rx: number, ry: number, turn: number): void {
	pen.fillStyle = "rgba(255,255,255,.92)";
	pen.beginPath();
	pen.ellipse(x, y, rx, ry, turn, 0, TAU);
	pen.fill();
}

/** `picture` rows of characters, one square each; `paints` gives each character its colour. */
function pixels(pen: Pen, picture: readonly string[], size: number, paints: Readonly<Record<string, string>>): void {
	const left = (-(picture[0]?.length ?? 0) * size) / 2, top = (-picture.length * size) / 2;
	const each = (grow: number, paint: (c: string) => string | undefined): void => {
		picture.forEach((row, y) => [...row].forEach((c, x) => {
			const color = c === "." ? undefined : paint(c);
			if (!color) return;
			pen.fillStyle = color;
			pen.fillRect(left + x * size - grow, top + y * size - grow, size + grow * 2 + 0.5, size + grow * 2 + 0.5);
		}));
	};
	each(17, () => WHITE);
	each(7, () => INK);
	each(0, (c) => paints[c]);
}

function letter(pen: Pen, word: Lettering, x: number, y: number, size: number, turn: number, paint: string | CanvasGradient, line = 9, edge = 14): void {
	pen.save();
	pen.translate(x, y);
	pen.rotate(turn);
	const k = size / 100;
	pen.scale(k, k);
	pen.translate(-word.width / 2, 36);
	stick(pen, new Path2D(word.path), paint, line / k, edge / k);
	pen.restore();
}

function windowFrame(pen: Pen, w: number, h: number, bar: number, line: number): void {
	const body = box(-w / 2, -h / 2, w, h, bar * 0.55);
	stick(pen, body, down(pen, "rgba(255,240,250,1)", "rgba(214,232,255,1)", h / 2), line, line * 1.6);
	pen.save();
	pen.clip(body);
	const g = pen.createLinearGradient(-w / 2, 0, w / 2, 0);
	g.addColorStop(0, "#ffb0d6");
	g.addColorStop(1, "#c8b6ff");
	pen.fillStyle = g;
	pen.fillRect(-w / 2, -h / 2, w, bar);
	pen.fillStyle = INK;
	pen.fillRect(-w / 2, -h / 2 + bar, w, line);
	pen.restore();
	[YELLOW, "#9fe8d2", WHITE].forEach((paint, i) => {
		pen.fillStyle = paint;
		pen.beginPath();
		pen.arc(w / 2 - bar * (0.55 + i * 0.72), -h / 2 + bar / 2, bar * 0.23, 0, TAU);
		pen.fill();
	});
}

const SMALL: Readonly<Partial<Record<StickerId, (pen: Pen) => void>>> = {
	heart(pen) {
		stick(pen, new Path2D(HEART), down(pen, "#ffa6cf", DEEP));
		shine(pen, -42, -36, 17, 11, -0.7);
		shine(pen, -60, -10, 5, 7, 0);
	},
	lavender(pen) {
		stick(pen, new Path2D(HEART), down(pen, "#e6d8ff", "#a98bff"));
		shine(pen, -42, -36, 17, 11, -0.7);
	},
	star(pen) {
		stick(pen, star(5, 100, 52, 16), down(pen, "#fff0a6", "#ffc13d"));
		shine(pen, -20, -30, 13, 8, -0.8);
	},
	blueStar(pen) {
		stick(pen, star(5, 100, 52, 16), down(pen, "#e2f5ff", "#7cc8ff"));
		shine(pen, -20, -30, 13, 8, -0.8);
	},
	sparkle(pen) {
		const path = new Path2D("M0-112C8-34 34-8 112 0C34 8 8 34 0 112C-8 34-34 8-112 0C-34-8-8-34 0-112Z");
		pen.shadowColor = "rgba(255,190,225,.9)";
		pen.shadowBlur = 14;
		pen.fillStyle = "#ffffff";
		pen.fill(path);
	},
	pixelHeart: (pen) => pixels(pen, [".aa..aa.", "awaaaaaa", "aaaaaaab", "aaaaaabb", ".aaaabb.", "..aabb..", "...bb..."], 21, { a: DEEP, b: "#e0438c", w: WHITE }),
	cat: (pen) => pixels(pen, ["a.......a", "aa.....aa", "aaaaaaaaa", "aakaaakaa", "aakaaakaa", "apaaraapa", "aaararaaa", ".aaaaaaa."], 19, { a: "#fff1f7", k: INK, p: PINK, r: "#d8578f" }),
	pixels: (pen) => pixels(pen, ["..a..", ".aba.", "abwba", ".aba.", "..a.."], 26, { a: LAVENDER, b: "#efe6ff", w: YELLOW }),
	strawberry(pen) {
		stick(pen, new Path2D("M0 92C-44 72-80 18-74-22C-70-50-34-54 0-44C34-54 70-50 74-22C80 18 44 72 0 92Z"), down(pen, "#ff8cae", "#ff3f76"));
		pen.fillStyle = "#fff0b8";
		for (const [x, y] of [[-40, -8], [0, -14], [40, -8], [-22, 22], [22, 22], [0, 52], [-46, 20], [46, 20]] as const) {
			pen.beginPath();
			pen.ellipse(x, y, 4.5, 7.5, 0, 0, TAU);
			pen.fill();
		}
		stick(pen, new Path2D("M0-34C-20-20-40-24-56-40C-38-46-32-58-14-60C-10-74-4-84 6-94C8-80 8-72 14-60C32-58 38-46 56-40C40-24 20-20 0-34Z"), "#8fdc9c", 6, 0);
		shine(pen, -50, -20, 7, 13, 0.3);
	},
	cherries(pen) {
		pen.lineCap = "round";
		for (const [paint, width] of [[WHITE, 34], [INK, 18], ["#8fdc9c", 6]] as const) {
			pen.strokeStyle = paint;
			pen.lineWidth = width;
			pen.stroke(new Path2D("M-44 28C-40-20-14-60 30-88M44 40C46-6 42-48 30-88"));
		}
		for (const [x, y] of [[-44, 44], [46, 54]] as const) {
			pen.save();
			pen.translate(x, y);
			stick(pen, blob([0, 0, 38]), down(pen, "#ff86a8", "#f0356c", 40));
			shine(pen, -14, -14, 9, 6, -0.7);
			pen.restore();
		}
		stick(pen, new Path2D("M30-88C52-108 88-100 100-74C74-64 46-66 30-88Z"), "#a6e8a8", 6, 8);
	},
	cloud(pen) {
		const path = blob([-56, 22, 40], [-14, -12, 52], [42, 4, 44], [74, 30, 30], [0, 34, 34]);
		pen.fillStyle = "rgba(186,160,240,.45)";
		pen.translate(0, 9);
		pen.fill(path);
		pen.translate(0, -9);
		pen.fillStyle = down(pen, "#ffffff", "#ffe9f5", 70);
		pen.fill(path);
	},
	puff(pen) {
		const path = blob([-46, 26, 44], [-34, -34, 42], [30, -40, 48], [58, 14, 42], [10, 40, 48], [0, 0, 50]);
		pen.lineJoin = "round";
		pen.strokeStyle = INK;
		pen.lineWidth = 12;
		pen.stroke(path);
		pen.fillStyle = "#fffafd";
		pen.fill(path);
		pen.strokeStyle = "#f3b8d8";
		pen.lineWidth = 7;
		pen.lineCap = "round";
		pen.stroke(new Path2D("M-50 40C-30 54-14 48-8 36M28-46C46-46 56-30 52-16"));
	},
	bubble(pen) {
		const g = pen.createRadialGradient(-20, -26, 10, 0, 0, 104);
		g.addColorStop(0, "rgba(255,255,255,.1)");
		g.addColorStop(0.68, "rgba(214,232,255,.22)");
		g.addColorStop(0.86, "rgba(255,190,232,.55)");
		g.addColorStop(1, "rgba(190,236,255,.95)");
		pen.fillStyle = g;
		pen.fill(blob([0, 0, 104]));
		pen.strokeStyle = "rgba(255,255,255,.95)";
		pen.lineWidth = 5;
		pen.stroke(blob([0, 0, 104]));
		shine(pen, -46, -50, 27, 14, -0.75);
		shine(pen, 52, 54, 9, 6, -0.75);
	},
	loader(pen) {
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * TAU, r = 10 + i * 2.2;
			pen.globalAlpha = 0.3 + (i / 7) * 0.7;
			pen.fillStyle = i % 2 ? DEEP : "#a98bff";
			pen.beginPath();
			pen.arc(Math.cos(a) * 70, Math.sin(a) * 70, r, 0, TAU);
			pen.fill();
		}
	},
	paper(pen) {
		pen.fillStyle = WHITE;
		pen.fill(box(-40, -70, 80, 140, 12));
	},
	ribbon(pen) {
		pen.lineCap = "round";
		const path = new Path2D("M-96 26C-64-46-40-46-24 8C-10 56 14 56 28 6C42-44 66-44 98 26");
		pen.strokeStyle = "rgba(255,255,255,1)";
		pen.lineWidth = 26;
		pen.stroke(path);
		pen.strokeStyle = "rgba(0,0,0,.1)";
		pen.lineWidth = 7;
		pen.stroke(new Path2D("M-24 14C-10 60 14 60 28 12"));
	},
	crown(pen) {
		stick(pen, new Path2D("M-84 58L-96-34L-46 4L0-68L46 4L96-34L84 58Q0 78-84 58Z"), down(pen, "#ffeb9c", "#ffb92e", 70));
		for (const [x, y, paint] of [[-96, -40, PINK], [0, -76, DEEP], [96, -40, PINK]] as const) {
			pen.save();
			pen.translate(x, y);
			stick(pen, blob([0, 0, 13]), paint, 5, 5);
			pen.restore();
		}
		pen.save();
		pen.translate(0, 30);
		pen.scale(0.27, 0.27);
		stick(pen, new Path2D(HEART), DEEP, 14, 0);
		pen.restore();
		shine(pen, -62, 16, 7, 16, 0.2);
	},
	bang(pen) {
		stick(pen, new Path2D("M-26-92Q0-108 26-92L14 26Q0 36-14 26Z"), down(pen, "#fff0a0", "#ffbe2e"), 8, 11);
		pen.save();
		pen.translate(0, 70);
		stick(pen, blob([0, 0, 18]), "#ffbe2e", 8, 11);
		pen.restore();
	},
	drop(pen) {
		stick(pen, new Path2D("M0-104C18-50 66-10 66 34C66 74 36 98 0 98C-36 98-66 74-66 34C-66-10-18-50 0-104Z"), down(pen, "#e9f9ff", "#79ccff", 100));
		shine(pen, -28, 34, 11, 24, 0.25);
	},
	miniWindow(pen) {
		windowFrame(pen, 196, 150, 34, 6);
		pen.fillStyle = "#ffc3de";
		pen.fill(box(-74, -8, 92, 14, 7));
		pen.fillStyle = "#cdbcff";
		pen.fill(box(-74, 18, 62, 14, 7));
		pen.save();
		pen.translate(56, 24);
		pen.scale(0.32, 0.32);
		pen.fillStyle = DEEP;
		pen.fill(new Path2D(HEART));
		pen.restore();
	},
	note(pen) {
		const path = blob([-34, 62, 30]);
		path.addPath(new Path2D("M-20 62L-20-84Q26-74 58-34Q62-14 50 2Q36-24-4-34L-4 62Z"));
		stick(pen, path, "#a98bff");
	},
	dot(pen) {
		pen.fillStyle = WHITE;
		pen.fill(blob([0, 0, 90]));
	},
	ring(pen) {
		pen.strokeStyle = WHITE;
		pen.lineWidth = 16;
		pen.stroke(blob([0, 0, 104]));
	},
	glow(pen) {
		const g = pen.createRadialGradient(0, 0, 0, 0, 0, 126);
		g.addColorStop(0, "rgba(255,255,255,1)");
		g.addColorStop(0.25, "rgba(255,255,255,.55)");
		g.addColorStop(0.6, "rgba(255,255,255,.14)");
		g.addColorStop(1, "rgba(255,255,255,0)");
		pen.fillStyle = g;
		pen.fillRect(-128, -128, 256, 256);
	},
	dash(pen) {
		pen.fillStyle = WHITE;
		pen.fill(new Path2D("M-116 0Q0-15 116 0Q0 15-116 0Z"));
	},
	burst(pen) {
		stick(pen, star(12, 110, 74, 6), down(pen, "#fffbe8", "#ffe59a"), 6, 0);
	},
	knock: (pen) => letter(pen, KNOCK, 0, 0, 92, -0.12, down(pen, "#ffd9ec", "#cdbcff", 60), 0, 0),
	flower(pen) {
		const petals = blob(...Array.from({ length: 5 }, (_, i) => [Math.cos(i * TAU / 5 - TAU / 4) * 50, Math.sin(i * TAU / 5 - TAU / 4) * 50, 40] as const));
		stick(pen, petals, down(pen, "#fff", "#ffd2e6"), 6, 10);
		pen.fillStyle = YELLOW;
		pen.fill(blob([0, 0, 24]));
	},
	mint(pen) {
		stick(pen, blob([0, 0, 78]), "#c8f5e6");
		pen.fillStyle = WHITE;
		for (let i = 0; i < 3; i++) {
			pen.beginPath();
			pen.moveTo(0, 0);
			pen.arc(0, 0, 78, (i / 3) * TAU, (i / 3 + 1 / 6) * TAU);
			pen.fill();
		}
	},
	shards(pen) {
		pen.lineCap = "round";
		for (const [paint, width] of [[INK, 26], [YELLOW, 13]] as const) {
			pen.strokeStyle = paint;
			pen.lineWidth = width;
			pen.stroke(new Path2D("M-70 40L-104-20M0 14L0-84M70 40L104-20"));
		}
	},
	heartLine(pen) {
		pen.strokeStyle = WHITE;
		pen.lineWidth = 14;
		pen.lineJoin = "round";
		pen.stroke(new Path2D(HEART));
	},
};

function circles(pen: Pen, outer: boolean): void {
	pen.strokeStyle = pen.fillStyle = WHITE;
	pen.lineJoin = "round";
	const ring = (r: number, w: number): void => {
		pen.lineWidth = w;
		pen.stroke(blob([0, 0, r]));
	};
	const around = (count: number, r: number, turn: number, draw: (i: number) => void): void => {
		for (let i = 0; i < count; i++) {
			pen.save();
			pen.rotate((i / count) * TAU + turn);
			pen.translate(0, -r);
			draw(i);
			pen.restore();
		}
	};
	if (outer) {
		ring(486, 9);
		ring(468, 3);
		ring(384, 5);
		around(12, 426, 0, (i) => {
			pen.scale(0.32, 0.32);
			if (i % 3 === 0) pen.fill(new Path2D(HEART));
			else if (i % 3 === 1) pen.fill(star(5, 100, 48, 10));
			else for (const [x, y] of [[0, -44], [-44, 0], [44, 0], [0, 44]] as const) pen.fillRect(x - 20, y - 20, 40, 40);
		});
		around(72, 477, 0, () => pen.fillRect(-1.5, -9, 3, 18));
		around(24, 392, TAU / 48, () => pen.fill(blob([0, 0, 5])));
		return;
	}
	ring(330, 5);
	ring(316, 2);
	pen.lineWidth = 6;
	pen.stroke(star(5, 316, 158));
	pen.stroke(star(5, 316, 121));
	ring(124, 5);
	around(5, 226, TAU / 10, () => {
		pen.scale(0.36, 0.36);
		pen.fill(new Path2D(HEART));
	});
	around(20, 348, 0, (i) => {
		if (i % 2) pen.fillRect(-7, -7, 14, 14);
		else pen.fill(blob([0, 0, 6]));
	});
}

const LARGE: Readonly<Partial<Record<StickerId, (pen: Pen) => void>>> = {
	circle: (pen) => circles(pen, true),
	inner: (pen) => circles(pen, false),
	hello(pen) {
		const path = new Path2D();
		path.ellipse(-14, -10, 448, 190, 0, 0.32, TAU - 0.02);
		path.lineTo(496, 176);
		path.closePath();
		stick(pen, path, WHITE, 9, 0);
		pen.fillStyle = "#ffe3f0";
		for (let i = 0; i < 26; i++) pen.fill(blob([-330 + (i % 13) * 54, 96 + Math.floor(i / 13) * 30, 9 - (i % 13) * 0.4]));
		letter(pen, HELLO, -20, -18, 178, -0.05, down(pen, "#ffa2cd", "#ff4f9a", 70), 8, 10);
	},
	tada(pen) {
		letter(pen, TADA, 0, 0, 226, -0.06, down(pen, "#fff2a8", "#ff9d5c", 70), 13, 17);
	},
	gasp(pen) {
		letter(pen, GASP, 0, 0, 170, 0.07, down(pen, "#ffffff", "#8fd0ff", 70), 13, 16);
	},
	heave(pen) {
		letter(pen, HEAVE, 0, 0, 136, -0.08, down(pen, "#ffd6ea", "#ff5fa4", 70), 11, 14);
	},
	window(pen) {
		windowFrame(pen, 690, 440, 66, 9);
		pen.strokeStyle = "rgba(201,178,255,.35)";
		pen.lineWidth = 2;
		for (let x = -300; x <= 300; x += 50) pen.stroke(new Path2D(`M${x}-140V205`));
		for (let y = -120; y <= 190; y += 50) pen.stroke(new Path2D(`M-332 ${y}H332`));
		pen.fillStyle = "rgba(255,255,255,.55)";
		pen.fill(new Path2D("M-330 60L-150-140H-60L-330 160Z"));
		for (const [x, paint] of [[-300, DEEP], [-262, PEACH], [-224, BLUE]] as const) {
			pen.fillStyle = paint;
			pen.fill(blob([x, -187, 11]));
		}
		pen.fillStyle = VANILLA;
		pen.fill(box(-190, -199, 250, 24, 12));
	},
};

/** The whole sheet; `scale` above 1 is for large screens. */
export function drawStickers(scale: number): CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(SHEET_WIDTH * scale);
	canvas.height = Math.round(SHEET_HEIGHT * scale);
	const pen = canvas.getContext("2d")!;
	for (const [id, [x, y, w, h]] of Object.entries(STICKERS) as [StickerId, Cell][]) {
		pen.save();
		pen.scale(scale, scale);
		pen.translate(x + w / 2, y + h / 2);
		pen.beginPath();
		pen.rect(-w / 2, -h / 2, w, h);
		pen.clip();
		(SMALL[id] ?? LARGE[id])?.(pen);
		pen.restore();
	}
	const texture = new CanvasTexture(canvas);
	texture.flipY = false;
	texture.premultiplyAlpha = true;
	texture.colorSpace = NoColorSpace;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.magFilter = LinearFilter;
	return texture;
}
