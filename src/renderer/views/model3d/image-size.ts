/**
 * How big a picture says it is, read from its first bytes. A 25 KB PNG can
 * unpack to a gigabyte, so this has to be known before anything decodes it.
 * Only PNG, JPEG and WebP; null for everything else and for a broken header.
 */

export type ImageSize = { readonly width: number; readonly height: number };

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

function read(bytes: Uint8Array): ImageSize | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes[0] === 0x89 && ascii(bytes, 1, "PNG\r\n\x1a\n") && ascii(bytes, 12, "IHDR")) return { width: view.getUint32(16), height: view.getUint32(20) };
	if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) {
		if (ascii(bytes, 12, "VP8X")) return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(26, true) >>> 8) + 1 };
		if (ascii(bytes, 12, "VP8L") && bytes[20] === 0x2f) {
			const bits = view.getUint32(21, true);
			return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
		}
		if (ascii(bytes, 12, "VP8 ")) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
		return null;
	}
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	// JPEG: walk the segments to the frame header (SOF), which comes before any pixels.
	for (let at = 2; at < bytes.length; ) {
		if (bytes[at] !== 0xff) return null;
		const marker = view.getUint8(at + 1);
		if (marker === 0xff) {
			at += 1; // padding
			continue;
		}
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
		const length = view.getUint16(at + 2);
		if (marker === 0xda || length < 2) return null;
		at += 2 + length;
	}
	return null;
}

export function imageSize(bytes: Uint8Array): ImageSize | null {
	try {
		const size = read(bytes);
		return size && size.width > 0 && size.height > 0 ? size : null;
	} catch {
		return null; // cut off inside its header
	}
}
