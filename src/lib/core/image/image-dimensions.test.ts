import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { BINARY_PROBE_BYTES } from '../file-text.ts';
import {
	bytesToKnowDimensions,
	imageDimensionsOf,
	RASTER_HEADER_BYTES
} from './image-dimensions.ts';
import { IMAGE_FORMATS, imageFormatOf, SVG_BYTES, type ImageFormat } from './image-format.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

const bytes = (...values: readonly (number | string | Uint8Array)[]): Uint8Array =>
	new Uint8Array(
		values.flatMap((v) =>
			typeof v === 'number'
				? [v]
				: typeof v === 'string'
					? Array.from({ length: v.length }, (_, i) => v.charCodeAt(i))
					: Array.from(v)
		)
	);

const u16be = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const u16le = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff];
const u24le = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const u32be = (n: number): number[] => [...u16be(n >>> 16), ...u16be(n)];

/** The start of a PNG: its signature and IHDR chunk, as `tests/support/png.ts` writes them. */
const png = (width: number, height: number): Uint8Array =>
	bytes(
		0x89,
		'PNG',
		0x0d,
		0x0a,
		0x1a,
		0x0a,
		...u32be(13),
		'IHDR',
		...u32be(width),
		...u32be(height),
		8,
		6,
		0,
		0,
		0,
		0,
		0,
		0,
		0
	);

const gif = (width: number, height: number): Uint8Array =>
	bytes('GIF89a', ...u16le(width), ...u16le(height), 0xf7, 0, 0);

const riff = (chunk: string, body: readonly number[]): Uint8Array =>
	bytes('RIFF', 0, 0, 0, 0, 'WEBP', chunk, ...u32be(body.length).reverse(), ...body);

const webpLossy = (width: number, height: number): Uint8Array =>
	riff('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height), 0, 0]);

const webpLossless = (width: number, height: number): Uint8Array => {
	const bits = (width - 1) | ((height - 1) << 14);
	return riff('VP8L', [
		0x2f,
		bits & 0xff,
		(bits >> 8) & 0xff,
		(bits >> 16) & 0xff,
		(bits >>> 24) & 0xff
	]);
};

const webpExtended = (width: number, height: number): Uint8Array =>
	riff('VP8X', [0x10, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]);

/** A JPEG segment: its marker and its length, which counts itself. */
const segment = (marker: number, body: readonly number[] | Uint8Array): number[] => [
	0xff,
	marker,
	...u16be(body.length + 2),
	...Array.from(body)
];

const frame = (width: number, height: number, marker = 0xc0): number[] =>
	segment(marker, [8, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);

/** An Exif APP1 segment whose first IFD holds an orientation, big- or little-endian. */
const exif = (orientation: number, little: boolean): number[] => {
	const u16 = little ? u16le : u16be;
	const u32 = (n: number): number[] => (little ? u32be(n).reverse() : u32be(n));
	return segment(0xe1, [
		...Array.from(bytes('Exif', 0, 0, little ? 'II' : 'MM')),
		...u16(42),
		...u32(8),
		...u16(1),
		...u16(0x0112),
		...u16(3),
		...u32(1),
		...u16(orientation),
		0,
		0,
		...u32(0)
	]);
};

const jpeg = (...segments: readonly number[][]): Uint8Array =>
	bytes(0xff, 0xd8, new Uint8Array(segments.flat()), 0xff, 0xda);

const svg = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('image dimensions', () => {
	it('are read from each raster format’s header', () => {
		expect(imageDimensionsOf('png', png(48, 32))).toEqual({ width: 48, height: 32 });
		expect(imageDimensionsOf('gif', gif(640, 480))).toEqual({ width: 640, height: 480 });
		expect(imageDimensionsOf('webp', webpLossy(300, 200))).toEqual({ width: 300, height: 200 });
		expect(imageDimensionsOf('webp', webpLossless(16383, 1))).toEqual({ width: 16383, height: 1 });
		expect(imageDimensionsOf('webp', webpExtended(20000, 3))).toEqual({ width: 20000, height: 3 });
		expect(imageDimensionsOf('jpeg', jpeg(frame(1920, 1080)))).toEqual({
			width: 1920,
			height: 1080
		});
	});

	it('come back as written for any size each format can hold', () => {
		const formats: readonly [ImageFormat, (w: number, h: number) => Uint8Array, number][] = [
			['png', png, 0x7fffffff],
			['gif', gif, 0xffff],
			['webp', webpLossy, 0x3fff],
			['webp', webpLossless, 0x4000],
			['webp', webpExtended, 1 << 24],
			['jpeg', (w, h) => jpeg(frame(w, h)), 0xffff]
		];
		for (const [format, write, most] of formats) {
			fc.assert(
				fc.property(
					fc.integer({ min: 1, max: Math.min(most, 1 << 24) }),
					fc.integer({ min: 1, max: Math.min(most, 1 << 24) }),
					(width, height) => {
						expect(imageDimensionsOf(format, write(width, height))).toEqual({ width, height });
					}
				),
				{ numRuns: 50 }
			);
		}
	});

	it('of a JPEG are its first frame header’s, past other segments, fill bytes and restart markers', () => {
		const comment = segment(0xfe, Array.from(bytes('made by hand')));
		const tables = segment(0xc4, [0, 1, 2, 3]);
		const arithmetic = segment(0xcc, [0, 1]);
		expect(
			imageDimensionsOf(
				'jpeg',
				bytes(
					0xff,
					0xd8,
					...segment(0xe0, Array.from(bytes('JFIF', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0))),
					...comment,
					0xff,
					0xff,
					...tables,
					0xff,
					0xd0,
					...arithmetic,
					...frame(64, 48, 0xc2),
					...frame(1, 1)
				)
			)
		).toEqual({ width: 64, height: 48 });
	});

	it('of a JPEG turned a quarter by its Exif orientation are swapped, as the browser draws it', () => {
		for (const little of [true, false]) {
			for (const orientation of [1, 2, 3, 4]) {
				expect(imageDimensionsOf('jpeg', jpeg(exif(orientation, little), frame(40, 30)))).toEqual({
					width: 40,
					height: 30
				});
			}
			for (const orientation of [5, 6, 7, 8]) {
				expect(imageDimensionsOf('jpeg', jpeg(exif(orientation, little), frame(40, 30)))).toEqual({
					width: 30,
					height: 40
				});
			}
		}
	});

	it('of a JPEG are unknown when its frame header is past the bytes read', () => {
		const large = segment(0xe2, new Uint8Array(0xfff0));
		const whole = jpeg(large, large, large, large, large, frame(10, 10));
		expect(whole.length).toBeGreaterThan(RASTER_HEADER_BYTES);
		expect(imageDimensionsOf('jpeg', whole)).toEqual({ width: 10, height: 10 });
		expect(imageDimensionsOf('jpeg', whole.subarray(0, RASTER_HEADER_BYTES))).toBeUndefined();
	});

	it('are unknown for a damaged header, or a size of nothing', () => {
		expect(imageDimensionsOf('png', png(0, 10))).toBeUndefined();
		expect(imageDimensionsOf('png', png(10, 10).subarray(0, 22))).toBeUndefined();
		expect(
			imageDimensionsOf('png', bytes(...png(4, 4).subarray(0, 12), 'IDAT', 0, 0, 0, 4))
		).toBeUndefined();
		expect(imageDimensionsOf('gif', gif(0, 0))).toBeUndefined();
		expect(imageDimensionsOf('gif', bytes('GIF89a', 1))).toBeUndefined();
		expect(
			imageDimensionsOf('webp', riff('VP8 ', [0x30, 1, 0, 0, 0, 0, 4, 0, 4, 0]))
		).toBeUndefined();
		expect(imageDimensionsOf('webp', riff('VP8L', [0x00, 0, 0, 0, 0]))).toBeUndefined();
		expect(imageDimensionsOf('webp', riff('ALPH', [0, 0, 0, 0]))).toBeUndefined();
		// A frame header whose height is given later, in a DNL segment.
		expect(imageDimensionsOf('jpeg', jpeg(frame(10, 0)))).toBeUndefined();
		expect(imageDimensionsOf('jpeg', bytes(0xff, 0xd8, 0xff, 0xda, 0, 2))).toBeUndefined();
		expect(imageDimensionsOf('jpeg', bytes(0xff, 0xd8, 0x00, 0xc0))).toBeUndefined();
		expect(imageDimensionsOf('jpeg', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 1))).toBeUndefined();
	});

	it('never throw, whatever the bytes', () => {
		fc.assert(
			fc.property(
				fc.constantFrom(...IMAGE_FORMATS),
				fc.uint8Array({ maxLength: 200 }),
				fc.constantFrom(png(3, 3), gif(3, 3), webpLossy(3, 3), jpeg(exif(6, true), frame(3, 3))),
				fc.nat(),
				(format, noise, start, cut) => {
					const cutShort = bytes(start.subarray(0, cut % (start.length + 1)), noise);
					expect(() => imageDimensionsOf(format, noise)).not.toThrow();
					expect(() => imageDimensionsOf(format, cutShort)).not.toThrow();
				}
			)
		);
	});

	it('of an SVG are as the browser sizes it from its root’s width, height and viewBox', () => {
		const cases: readonly [string, { width: number; height: number } | undefined][] = [
			[
				'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"/>',
				{ width: 32, height: 24 }
			],
			["<svg width='32px' height='16.4px' viewBox='0 0 1 1'>", { width: 32, height: 16 }],
			// Each as Chromium gives it: only a viewBox is its shape fitted within 300 × 150.
			['<svg viewBox="0 0 24 12"><rect/></svg>', { width: 300, height: 150 }],
			['<svg viewBox="0 0 10 20">', { width: 75, height: 150 }],
			['<svg viewBox="0 0 24 24">', { width: 150, height: 150 }],
			['<svg viewBox="0 0 1000 7">', { width: 300, height: 2 }],
			['<svg viewBox="0 0 7 1000">', { width: 1, height: 150 }],
			['<svg viewBox="-5,-5,100,49.5">', { width: 300, height: 149 }],
			['<svg width="16.4" height="10.6">', { width: 16, height: 11 }],
			['<svg width="10" viewBox="0 0 10 20">', { width: 10, height: 20 }],
			['<svg height="30px" viewBox="0 0 3 2">', { width: 45, height: 30 }],
			['<svg width=" 10 " height="5">', { width: 10, height: 5 }],
			['<svg viewBox="0 0 0 10">', undefined],
			['<svg width="10">', undefined],
			[
				'\uFEFF<?xml version="1.0"?>\n<!-- a <svg width="1" height="1"> comment -->\n' +
					'<!DOCTYPE svg [ <!ENTITY a "b>"> ]>\n<svg\n  width="64"\n  height="48"\n>',
				{ width: 64, height: 48 }
			],
			[
				'<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="8" height="9">',
				{ width: 8, height: 9 }
			],
			['<svg width="100%" height="100%" viewBox="0 0 10 10">', undefined],
			['<svg width="10em" height="10">', undefined],
			// Chromium takes a number ending in a point for no width at all.
			['<svg width="10." height="10">', undefined],
			['<svg width="10%" viewBox="0 0 10 10">', undefined],
			['<svg width="0" height="10">', undefined],
			['<svg>', undefined],
			['<svg viewBox="0 0 10">', undefined],
			['<svg title="a > b" width="5" height="6">', { width: 5, height: 6 }],
			['<svg width="5" width="6" height="6">', undefined],
			['<svg width="5" height="6"', undefined],
			['<html><svg width="5" height="6"></svg></html>', undefined],
			['<svgx width="5" height="6">', undefined],
			['<!-- never closed <svg width="5" height="6">', undefined]
		];
		for (const [text, expected] of cases) {
			expect(imageDimensionsOf('svg', svg(text)), text).toEqual(expected);
		}
	});

	it('of an SVG are read only within the bytes that say it is one', () => {
		const late = svg(`<!--${' '.repeat(SVG_BYTES)}--><svg width="5" height="6">`);
		expect(imageDimensionsOf('svg', late)).toBeUndefined();
	});

	it('read as much of a file as its name needs', () => {
		expect(bytesToKnowDimensions(path('a.png'))).toBe(RASTER_HEADER_BYTES);
		expect(bytesToKnowDimensions(path('b/c.JPEG'))).toBe(RASTER_HEADER_BYTES);
		expect(bytesToKnowDimensions(path('d.svg'))).toBe(SVG_BYTES);
		expect(bytesToKnowDimensions(path('e.bin'))).toBe(BINARY_PROBE_BYTES);
		// What is read to know its size is enough to know its format too.
		expect(imageFormatOf(path('a.png'), png(1, 1))).toBe('png');
	});
});
