/** Exact PNG comparison (scripts/png-pixels.ts): one channel of one pixel is a difference. */
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { capturePng } from './capture-png.ts';
import { comparePngPixels } from './png-pixels.ts';

/** A PNG of the given size, filled with one colour, with some pixels changed. */
function image(
	width: number,
	height: number,
	changes: readonly { x: number; y: number; rgba: readonly number[] }[] = []
): Buffer {
	const png = new PNG({ width, height });
	png.data.fill(200);
	for (const { x, y, rgba } of changes) {
		rgba.forEach((value, c) => {
			png.data[(y * width + x) * 4 + c] = value;
		});
	}
	return PNG.sync.write(png);
}

describe('comparePngPixels', () => {
	it('finds two images with the same pixels the same', () => {
		expect(comparePngPixels(image(4, 3), image(4, 3))).toEqual({ kind: 'Same' });
	});

	it('accepts the first capture even when the same pixels were compressed differently', async () => {
		const png = PNG.sync.read(image(4, 3));
		const loose = PNG.sync.write(png, { deflateLevel: 0 });
		const tight = PNG.sync.write(png, { deflateLevel: 9 });
		expect(loose.equals(tight)).toBe(false);
		expect(comparePngPixels(loose, tight)).toEqual({ kind: 'Same' });
		let shots = 0;
		await capturePng(
			() => {
				shots++;
				return Promise.resolve(loose);
			},
			tight,
			() => {
				throw new Error('Unexpected recapture');
			}
		);
		expect(shots).toBe(1);
	});

	it('counts a difference of one in one channel of one pixel, with no tolerance', () => {
		const result = comparePngPixels(image(4, 3), image(4, 3, [{ x: 2, y: 1, rgba: [201] }]));
		expect(result.kind).toBe('Different');
		if (result.kind !== 'Different') return;
		expect(result.pixels).toBe(1);
		const diff = PNG.sync.read(result.diff);
		expect([...diff.data.subarray((1 * 4 + 2) * 4, (1 * 4 + 2) * 4 + 4)]).toEqual([
			255, 0, 255, 255
		]);
	});

	it('counts the pixels outside the smaller image when the sizes differ', () => {
		const result = comparePngPixels(image(4, 3), image(4, 4));
		expect(result).toMatchObject({
			kind: 'Different',
			pixels: 4,
			expectedSize: '4×3',
			actualSize: '4×4'
		});
	});
});

describe('capturePng', () => {
	const baseline = image(2, 1);
	const changed = image(2, 1, [{ x: 0, y: 0, rgba: [199] }]);

	it('requires consecutive matches after even a single changed channel', async () => {
		let shots = 0;
		let extra = 0;
		const frame = await capturePng(
			() => Promise.resolve(shots++ === 0 ? changed : baseline),
			baseline,
			(count) => {
				extra = count;
			}
		);
		expect(frame).toBe(baseline);
		expect(shots).toBe(3);
		expect(extra).toBe(2);
	});

	it('confirms a new image and stops at ten if the screen never settles', async () => {
		let extra = 0;
		const record = (count: number): void => {
			extra = count;
		};
		await capturePng(() => Promise.resolve(changed), undefined, record);
		expect(extra).toBe(1);
		let shots = 0;
		await expect(
			capturePng(() => Promise.resolve(shots++ % 2 === 0 ? changed : baseline), baseline, record)
		).rejects.toThrow('across 10 screenshots');
		expect(extra).toBe(9);
	});
});
