/**
 * Draw build/icon.icns, the macOS icon, from build/logo-1024-transparent.png.
 * Run it again only when the logo changes: `node scripts/make-icns.mjs`.
 *
 * An .icns is a list of PNGs, each behind a four-letter size code and a length,
 * so no Mac is needed to make one. The logo is drawn a little smaller than the
 * canvas, as macOS icons are: at full size it looks bigger than its neighbours
 * in the Dock.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SIZES = [
	["ic11", 32],
	["ic12", 64],
	["ic07", 128],
	["ic13", 256],
	["ic08", 256],
	["ic14", 512],
	["ic09", 512],
	["ic10", 1024],
];
const FILL = 0.88;

const file = (name) => fileURLToPath(new URL(`../build/${name}`, import.meta.url));
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

async function png(size) {
	const inner = Math.round(size * FILL);
	const before = Math.floor((size - inner) / 2);
	const after = size - inner - before;
	return sharp(file("logo-1024-transparent.png"))
		.resize(inner, inner, { fit: "contain", background: transparent })
		.extend({ top: before, left: before, bottom: after, right: after, background: transparent })
		.png({ compressionLevel: 9 })
		.toBuffer();
}

function block(type, data) {
	const head = Buffer.alloc(8);
	head.write(type, 0, "ascii");
	head.writeUInt32BE(data.length + 8, 4);
	return Buffer.concat([head, data]);
}

const blocks = [];
for (const [type, size] of SIZES) blocks.push(block(type, await png(size)));
const icns = block("icns", Buffer.concat(blocks));
writeFileSync(file("icon.icns"), icns);
console.log(`build/icon.icns: ${blocks.length} sizes, ${Math.round(icns.length / 1024)} KB`);
