/**
 * An image's width and height in pixels, read from the start of its bytes
 * (DESIGN 8.4), so the page can give a picture its place before it loads:
 * PNG's IHDR, GIF's logical screen, WebP's VP8, VP8L or VP8X header, a
 * JPEG's first frame header (SOFn), turned as its Exif orientation turns
 * it, as the browser draws it, and an SVG's as the browser sizes it from
 * its root's plain `width`, `height` and `viewBox`. Anything
 * else, a header that is damaged, or one past the bytes given, is unknown:
 * undefined, never an error, and the page learns the size when the picture
 * loads, as before.
 */
import { pixelCountOf } from '../pixel-count.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import {
	bytesToKnowFormat,
	extensionOf,
	RASTER_EXTENSIONS,
	SVG_BYTES,
	type ImageFormat
} from './image-format.ts';
import type { Dimensions } from './image-words.ts';

/**
 * How many of a raster image's first bytes are read to find its size: 256
 * KiB. A JPEG's frame header comes after its other segments, such as Exif
 * (at most 64 KiB, with its thumbnail), an ICC profile and XMP, which this
 * covers in all but a few files; a JPEG whose frame header starts later
 * has an unknown size. PNG, GIF and WebP say theirs in their first 30 bytes.
 */
export const RASTER_HEADER_BYTES = 256 * 1024;

/** The largest width or height believed: larger is taken for a damaged header. */
const MOST_PIXELS_ACROSS = 1 << 24;

/**
 * How many of a file's first bytes to read to know both whether it is an
 * image (`bytesToKnowFormat`) and, when it is, its size.
 */
export function bytesToKnowDimensions(path: RepoPath): number {
	return RASTER_EXTENSIONS.has(extensionOf(path))
		? Math.max(bytesToKnowFormat(path), RASTER_HEADER_BYTES)
		: bytesToKnowFormat(path);
}

/** A width and height, when both are whole numbers from 1 to the most believed. */
function dimensions(width: number, height: number): Dimensions | undefined {
	const fits = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= MOST_PIXELS_ACROSS;
	if (!fits(width) || !fits(height)) return undefined;
	return { width: pixelCountOf(width), height: pixelCountOf(height) };
}

/**
 * The width and height of an image of `format` that starts with `bytes`, or
 * undefined when its start does not say them.
 */
export function imageDimensionsOf(format: ImageFormat, bytes: Uint8Array): Dimensions | undefined {
	switch (format) {
		case 'png':
			return pngDimensions(bytes);
		case 'gif':
			return gifDimensions(bytes);
		case 'webp':
			return webpDimensions(bytes);
		case 'jpeg':
			return jpegDimensions(bytes);
		case 'svg':
			return svgDimensions(bytes);
	}
}

/** A view of the bytes that reads nothing past their end: undefined there. */
function reader(bytes: Uint8Array) {
	const byte = (at: number): number | undefined =>
		at >= 0 && at < bytes.length ? bytes[at] : undefined;
	const has = (at: number, length: number): boolean => at >= 0 && at + length <= bytes.length;
	return {
		has,
		byte,
		u16be: (at: number): number | undefined =>
			has(at, 2) ? ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0) : undefined,
		u16le: (at: number): number | undefined =>
			has(at, 2) ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) : undefined,
		u24le: (at: number): number | undefined =>
			has(at, 3)
				? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)
				: undefined,
		u32be: (at: number): number | undefined =>
			has(at, 4)
				? (bytes[at] ?? 0) * 0x1000000 +
					(((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0))
				: undefined,
		text: (at: number, expected: string): boolean =>
			has(at, expected.length) &&
			Array.from(expected).every((c, i) => bytes[at + i] === c.charCodeAt(0))
	};
}

/** PNG: the IHDR chunk comes first, its width and height at bytes 16 and 20. */
function pngDimensions(bytes: Uint8Array): Dimensions | undefined {
	const r = reader(bytes);
	if (!r.text(12, 'IHDR')) return undefined;
	const width = r.u32be(16);
	const height = r.u32be(20);
	return width === undefined || height === undefined ? undefined : dimensions(width, height);
}

/** GIF: the logical screen's width and height, at bytes 6 and 8. */
function gifDimensions(bytes: Uint8Array): Dimensions | undefined {
	const r = reader(bytes);
	const width = r.u16le(6);
	const height = r.u16le(8);
	return width === undefined || height === undefined ? undefined : dimensions(width, height);
}

/** WebP: its first chunk, at byte 12, is a lossy (VP8), lossless (VP8L) or extended (VP8X) header. */
function webpDimensions(bytes: Uint8Array): Dimensions | undefined {
	const r = reader(bytes);
	if (r.text(12, 'VP8 ')) {
		// A key frame's start code, then 14 bits of width and of height.
		if (r.byte(23) !== 0x9d || r.byte(24) !== 0x01 || r.byte(25) !== 0x2a) return undefined;
		const width = r.u16le(26);
		const height = r.u16le(28);
		if (width === undefined || height === undefined) return undefined;
		return dimensions(width & 0x3fff, height & 0x3fff);
	}
	if (r.text(12, 'VP8L')) {
		// A signature byte, then the width less one and the height less one in 14 bits each.
		if (r.byte(20) !== 0x2f || !r.has(21, 4)) return undefined;
		const [b0, b1, b2, b3] = [r.byte(21) ?? 0, r.byte(22) ?? 0, r.byte(23) ?? 0, r.byte(24) ?? 0];
		const width = 1 + (((b1 & 0x3f) << 8) | b0);
		const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
		return dimensions(width, height);
	}
	if (r.text(12, 'VP8X')) {
		// Flags and reserved bytes, then the canvas's width less one and height less one, 24 bits each.
		const width = r.u24le(24);
		const height = r.u24le(27);
		if (width === undefined || height === undefined) return undefined;
		return dimensions(width + 1, height + 1);
	}
	return undefined;
}

/**
 * The markers of a JPEG frame header: SOF0 to SOF15 but DHT (C4), JPG (C8)
 * and DAC (CC), which share the range.
 */
function isFrameHeader(marker: number): boolean {
	return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * JPEG: its segments are walked from the start, each skipped by its length,
 * to the first frame header, which holds the height and then the width. A
 * frame header's height of 0 says it is given later (DNL), so it is unknown.
 * The Exif orientation of an APP1 segment before it turns it a quarter for
 * orientations 5 to 8, as the browser does when it draws it.
 */
function jpegDimensions(bytes: Uint8Array): Dimensions | undefined {
	const r = reader(bytes);
	if (r.byte(0) !== 0xff || r.byte(1) !== 0xd8) return undefined;
	let at = 2;
	let turned = false;
	while (r.has(at, 2)) {
		if (r.byte(at) !== 0xff) return undefined;
		const marker = r.byte(at + 1);
		if (marker === undefined) return undefined;
		// Fill bytes: a marker may be preceded by any number of 0xFF.
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		// Markers that stand alone, with no length: TEM and RST0 to RST7.
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			at += 2;
			continue;
		}
		// The start of the scan or the end of the image come before any frame header only in a damaged file.
		if (marker === 0xda || marker === 0xd9 || marker === 0xd8) return undefined;
		const length = r.u16be(at + 2);
		if (length === undefined || length < 2) return undefined;
		if (isFrameHeader(marker)) {
			const height = r.u16be(at + 5);
			const width = r.u16be(at + 7);
			if (width === undefined || height === undefined) return undefined;
			return turned ? dimensions(height, width) : dimensions(width, height);
		}
		if (marker === 0xe1 && exifTurns(bytes.subarray(at + 4, at + 2 + length))) turned = true;
		at += 2 + length;
	}
	return undefined;
}

/**
 * Whether an APP1 segment's Exif says the image is turned a quarter
 * (orientation 5 to 8), so its width and height swap when drawn. Anything
 * that cannot be read says it is not.
 */
function exifTurns(segment: Uint8Array): boolean {
	const r = reader(segment);
	if (!r.text(0, 'Exif\0\0')) return false;
	const tiff = 6;
	const little = r.text(tiff, 'II');
	if (!little && !r.text(tiff, 'MM')) return false;
	const u16 = (at: number): number | undefined => (little ? r.u16le(at) : r.u16be(at));
	const u32 = (at: number): number | undefined => {
		if (!r.has(at, 4)) return undefined;
		if (!little) return r.u32be(at);
		const low = r.u16le(at) ?? 0;
		const high = r.u16le(at + 2) ?? 0;
		return high * 0x10000 + low;
	};
	if (u16(tiff + 2) !== 42) return false;
	const first = u32(tiff + 4);
	if (first === undefined) return false;
	const ifd = tiff + first;
	const count = u16(ifd);
	if (count === undefined) return false;
	for (let i = 0; i < count; i++) {
		const entry = ifd + 2 + i * 12;
		const tag = u16(entry);
		if (tag === undefined) return false;
		if (tag === 0x0112) {
			const orientation = u16(entry + 8);
			return orientation !== undefined && orientation >= 5 && orientation <= 8;
		}
	}
	return false;
}

const svgText = new TextDecoder('utf-8', { ignoreBOM: false });

/**
 * The size a browser gives a picture that has a shape but no size of its
 * own, such as an SVG with only a `viewBox`: the shape fitted within it.
 */
const DEFAULT_OBJECT = { width: 300, height: 150 } as const;

/**
 * SVG: its size as the browser gives the picture, from the root element:
 * its `width` and `height` when both are plain numbers, with or without
 * `px`; one of them with the shape of its `viewBox` for the other; and with
 * neither, its `viewBox`'s shape fitted within 300 × 150 pixels, each
 * rounded to a whole pixel, as Chromium does. A size in other units or in
 * percent, or one of the two with no `viewBox`, is unknown, as is one
 * with neither and no `viewBox`. The root is found past an XML
 * declaration, comments and a DOCTYPE, within `SVG_BYTES`.
 */
function svgDimensions(bytes: Uint8Array): Dimensions | undefined {
	const text = svgText.decode(bytes.subarray(0, SVG_BYTES));
	const tag = rootTag(text);
	if (tag === undefined) return undefined;
	const attributes = attributesOf(tag);
	if (attributes === undefined) return undefined;
	const width = attributes.get('width');
	const height = attributes.get('height');
	const w = width === undefined ? undefined : plainLength(width);
	const h = height === undefined ? undefined : plainLength(height);
	// A size given in a way not read here is unknown, whatever else is given.
	if ((width !== undefined && w === undefined) || (height !== undefined && h === undefined)) {
		return undefined;
	}
	if (w !== undefined && h !== undefined) return dimensions(Math.round(w), Math.round(h));
	const shape = viewBoxShape(attributes.get('viewBox'));
	if (shape === undefined) return undefined;
	if (w !== undefined)
		return dimensions(Math.round(w), Math.round((w * shape.height) / shape.width));
	if (h !== undefined)
		return dimensions(Math.round((h * shape.width) / shape.height), Math.round(h));
	const fit = Math.min(DEFAULT_OBJECT.width / shape.width, DEFAULT_OBJECT.height / shape.height);
	return dimensions(Math.round(shape.width * fit), Math.round(shape.height * fit));
}

/** The width and height of a `viewBox`, when both are plain numbers above nothing. */
function viewBoxShape(
	viewBox: string | undefined
): { readonly width: number; readonly height: number } | undefined {
	if (viewBox === undefined) return undefined;
	const parts = viewBox.trim().split(/[\s,]+/);
	if (parts.length !== 4) return undefined;
	const width = plainNumber(parts[2] ?? '');
	const height = plainNumber(parts[3] ?? '');
	return width === undefined || height === undefined || width <= 0 || height <= 0
		? undefined
		: { width, height };
}

/** A number written plainly, such as `32` or `12.5`. */
function plainNumber(text: string): number | undefined {
	if (!/^[+]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return undefined;
	const value = Number(text);
	return Number.isFinite(value) ? value : undefined;
}

/** A length in plain pixels, `32` or `32px`. */
function plainLength(text: string): number | undefined {
	const trimmed = text.trim();
	return plainNumber(trimmed.endsWith('px') ? trimmed.slice(0, -2) : trimmed);
}

/**
 * The text of the root `<svg …>` start tag, past what may come before it, or
 * undefined when the first element is not one or its tag is not closed.
 */
function rootTag(text: string): string | undefined {
	let at = 0;
	for (;;) {
		while (at < text.length && /\s/.test(text.charAt(at))) at++;
		if (text.startsWith('<?', at)) {
			const end = text.indexOf('?>', at + 2);
			if (end === -1) return undefined;
			at = end + 2;
		} else if (text.startsWith('<!--', at)) {
			const end = text.indexOf('-->', at + 4);
			if (end === -1) return undefined;
			at = end + 3;
		} else if (text.startsWith('<!DOCTYPE', at) || text.startsWith('<!doctype', at)) {
			const subset = text.indexOf('[', at);
			const close = text.indexOf('>', at);
			if (close === -1) return undefined;
			if (subset !== -1 && subset < close) {
				const end = text.indexOf(']', subset);
				if (end === -1) return undefined;
				const after = text.indexOf('>', end);
				if (after === -1) return undefined;
				at = after + 1;
			} else {
				at = close + 1;
			}
		} else {
			break;
		}
	}
	const name = /^<(?:[A-Za-z_][\w.-]*:)?svg(?=[\s/>])/.exec(text.slice(at, at + 64));
	if (name === null) return undefined;
	// The tag ends at the first `>` outside a quoted value.
	let quote: string | undefined;
	for (let i = at + name[0].length; i < text.length; i++) {
		const c = text.charAt(i);
		if (quote !== undefined) {
			if (c === quote) quote = undefined;
		} else if (c === '"' || c === "'") {
			quote = c;
		} else if (c === '>') {
			return text.slice(at + name[0].length, i);
		}
	}
	return undefined;
}

/** The attributes of a start tag's text, by name, or undefined when it cannot be read. */
function attributesOf(tag: string): ReadonlyMap<string, string> | undefined {
	const found = new Map<string, string>();
	const attribute = /\s*([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
	let at = 0;
	for (;;) {
		attribute.lastIndex = at;
		const match = attribute.exec(tag);
		if (match === null) break;
		const [, name = '', double, single] = match;
		if (found.has(name)) return undefined;
		found.set(name, double ?? single ?? '');
		at = attribute.lastIndex;
	}
	return /^\s*\/?\s*$/.test(tag.slice(at)) ? found : undefined;
}
