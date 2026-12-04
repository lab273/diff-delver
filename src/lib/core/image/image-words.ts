/**
 * Images as the page draws and describes them (DESIGN 8.4): how much larger
 * a small image is drawn so its pixels can be seen, and its size in words.
 */
import type { ByteSize } from '../byte-size.tiny.ts';
import type { PixelCount } from '../pixel-count.tiny.ts';
import { describeByteSize, formatCount } from '../viewer/words.ts';
import type { NotImageKind } from './image-format.ts';

/** The width and height of an image, in pixels. */
export interface Dimensions {
	readonly width: PixelCount;
	readonly height: PixelCount;
}

/** A small image is drawn larger, by a whole number, until its longer side is about this many pixels. */
const SMALL_DRAWN_TO = 192;

/** It is never drawn more than this many times its size. */
const MOST_ENLARGED = 8;

/**
 * How many times their size images are drawn, the same for each so they line
 * up: a whole number, so each pixel is a square of screen pixels, from 1 for
 * an image at least `SMALL_DRAWN_TO` pixels on its longer side up to
 * `MOST_ENLARGED` for a tiny one. Larger images are drawn at their size, or
 * narrower when the page is.
 */
export function drawnScale(images: readonly Dimensions[]): number {
	const longest = Math.max(0, ...images.map((d) => Math.max(d.width, d.height)));
	if (longest === 0) return 1;
	return Math.max(1, Math.min(MOST_ENLARGED, Math.floor(SMALL_DRAWN_TO / longest)));
}

/** "48 × 32 pixels", "1 × 1 pixel". */
export function describeDimensions(d: Dimensions): string {
	const unit = d.width === 1 && d.height === 1 ? 'pixel' : 'pixels';
	return `${formatCount(d.width)} × ${formatCount(d.height)} ${unit}`;
}

/**
 * What the count of pixels changed says when the images were compared larger
 * than their own size, as an SVG is: "compared at 6 times their size"; none
 * at their own size.
 */
export function describeComparedScale(factor: number): string | undefined {
	if (factor === 1) return undefined;
	return `compared at ${String(Math.round(factor * 100) / 100)} times their size`;
}

/** Whether two images differ in width or height. */
export function sameDimensions(a: Dimensions, b: Dimensions): boolean {
	return a.width === b.width && a.height === b.height;
}

/** The size of the area both images are drawn in, lined up at the top left: the wider and the taller. */
export function spanOf(a: Dimensions, b: Dimensions): Dimensions {
	return {
		width: a.width > b.width ? a.width : b.width,
		height: a.height > b.height ? a.height : b.height
	};
}

/**
 * An image too large to show and the largest shown, in words that never read
 * the same: "20 MB" and "16 MB", or, when both round to the same, exact bytes,
 * "16,777,217 bytes" and "16,777,216 bytes".
 */
export function describeTooLarge(
	size: ByteSize,
	largest: ByteSize
): { readonly size: string; readonly largest: string } {
	const [shown, most] = [describeByteSize(size), describeByteSize(largest)];
	if (shown !== most) return { size: shown, largest: most };
	return { size: `${formatCount(size)} bytes`, largest: `${formatCount(largest)} bytes` };
}

/**
 * A side of a file shown as an image that is no picture, such as the other
 * side of an image renamed to a name that is not an image's: "Not an image:
 * binary file, 140 bytes".
 */
export function describeNotImage(what: NotImageKind, size: ByteSize): string {
	switch (what) {
		case 'binary':
			return `Not an image: binary file, ${describeByteSize(size)}`;
		case 'text':
			return `Not an image: text file, ${describeByteSize(size)}`;
		case 'link':
			return 'Not an image: a symbolic link';
	}
}
