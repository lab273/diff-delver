import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import { parseObjectId, type ObjectId } from '../object-id.tiny.ts';
import { DelveReach, totalDiskUsage, type DelveDiskUsage } from './delve-sizes.ts';
import {
	describeDiskUsage,
	describeDiskUsageInFull,
	describeMeasuredSize,
	describeWhatDeletingFrees
} from './disk-words.ts';
import { parseTimestamp, type Timestamp } from '../timestamp.tiny.ts';

function time(ms: number): Timestamp {
	const parsed = parseTimestamp(ms);
	if (!parsed.ok) throw new Error('not a time');
	return parsed.value;
}

function size(n: number): ByteSize {
	const parsed = parseByteSize(n);
	if (!parsed.ok) throw new Error('not a size');
	return parsed.value;
}

function usage(own: number, shared: number): DelveDiskUsage {
	return { own: size(own), shared: size(shared) };
}

const MB = 1024 * 1024;

/** An object id made from a small number, for tests. */
function object(n: number): ObjectId {
	const parsed = parseObjectId(n.toString(16).padStart(40, '0'));
	if (!parsed.ok) throw new Error('not an object id');
	return parsed.value;
}

/** Each Delve's figures from what each reaches and each object's size, counted by `DelveReach`. */
function measure<Delve>(
	reaches: ReadonlyMap<Delve, readonly number[]>,
	sizes: ReadonlyMap<number, number>
): ReadonlyMap<Delve, DelveDiskUsage> {
	const reach = new DelveReach(reaches.keys());
	for (const [delve, objects] of reaches) for (const o of objects) reach.reaches(delve, object(o));
	const counted = [...reach.objects()];
	for (const [o, n] of sizes) {
		if (counted.includes(object(o))) reach.count(object(o), size(n));
	}
	return reach.figures();
}

describe('what each Delve takes on disk', () => {
	// a 10, b 20, c 40 and d 80 bytes: the first reaches a, b and c; the second c and d.
	const sizes = new Map([
		[1, 10],
		[2, 20],
		[3, 40],
		[4, 80]
	]);

	it('counts what one Delve alone reaches as its own and the rest as shared', () => {
		const measured = measure(
			new Map([
				['first', [1, 2, 3]],
				['second', [3, 4]]
			]),
			sizes
		);
		expect(measured.get('first')).toEqual(usage(30, 40));
		expect(measured.get('second')).toEqual(usage(80, 40));
	});

	it('gives a Delve alone in its store all it reaches, and one that reaches nothing nothing', () => {
		expect(measure(new Map([['only', [1, 2]]]), sizes).get('only')).toEqual(usage(30, 0));
		const measured = measure(
			new Map([
				['first', [1, 2]],
				['second', [2, 1]],
				['empty', []]
			]),
			sizes
		);
		expect(measured.get('first')).toEqual(usage(0, 30));
		expect(measured.get('empty')).toEqual(usage(0, 0));
	});

	it('counts an object once per Delve, and once however often its size is given', () => {
		const reach = new DelveReach(['first', 'second']);
		reach.reaches('first', object(1));
		reach.reaches('first', object(1));
		reach.reaches('second', object(2));
		reach.count(object(1), size(10));
		reach.count(object(1), size(10));
		// Missing from the store: its size is never given.
		reach.reaches('second', object(3));
		// Reached by no Delve.
		reach.count(object(9), size(1000));
		expect(reach.figures()).toEqual(
			new Map([
				['first', usage(10, 0)],
				['second', usage(0, 0)]
			])
		);
		expect([...reach.objects()]).toEqual([object(2), object(3)]);
	});

	it('agrees with what each Delve alone and together reaches, for any store', () => {
		const delves = ['a', 'b', 'c', 'd', 'e'];
		fc.assert(
			fc.property(
				fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 30 }),
				fc.array(fc.array(fc.nat({ max: 40 }), { maxLength: 40 }), {
					minLength: 1,
					maxLength: delves.length
				}),
				(objectSizes, reached) => {
					const sizeOf = new Map(objectSizes.map((n, o) => [o, n]));
					const reaches = new Map(reached.map((objects, i) => [delves[i] ?? '', objects]));
					const measured = measure(reaches, sizeOf);
					const total = (objects: Iterable<number>): number =>
						[...new Set(objects)].reduce((sum, o) => sum + (sizeOf.get(o) ?? 0), 0);
					for (const [delve, objects] of reaches) {
						const others = [...reaches].flatMap(([d, os]) => (d === delve ? [] : os));
						const own = [...new Set(objects)].filter((o) => !others.includes(o));
						expect(measured.get(delve)).toEqual(usage(total(own), total(objects) - total(own)));
					}
					expect(measured.size).toBe(reaches.size);
				}
			)
		);
	});

	it('adds a Delve up over stores', () => {
		expect(totalDiskUsage([usage(1, 2), usage(3, 4)])).toEqual(usage(4, 6));
		expect(totalDiskUsage([])).toEqual(usage(0, 0));
	});
});

describe('what a Delve takes on disk, in words', () => {
	it('says the own figure on the list, with "about"', () => {
		expect(describeDiskUsage(usage(40 * MB, 2 * MB))).toBe('About 40 MB on disk');
		expect(describeDiskUsage(usage(1536, 0))).toBe('About 1.5 KB on disk');
		expect(describeDiskUsage(usage(10, 5 * MB))).toBe('Almost nothing on disk of its own');
		expect(describeDiskUsage(usage(10, 0))).toBe('Almost nothing on disk');
	});

	it('says both figures in full', () => {
		expect(describeDiskUsageInFull(usage(40 * MB, 2 * MB))).toBe(
			'Deleting it frees about 40 MB. About 2 MB more is shared with other Delves of this repository, and stays.'
		);
		expect(describeDiskUsageInFull(usage(40 * MB, 0))).toBe('Deleting it frees about 40 MB.');
		expect(describeDiskUsageInFull(usage(0, 0))).toBe('Deleting it frees almost nothing.');
	});

	it('says what deleting frees, and when', () => {
		expect(describeWhatDeletingFrees(usage(40 * MB, 0))).toBe(
			'Deleting it frees about 40 MB on disk within about an hour.'
		);
		expect(describeWhatDeletingFrees(usage(0, 3 * MB))).toBe(
			'It frees almost no space on disk: what it holds is shared with other Delves of this repository.'
		);
		expect(describeWhatDeletingFrees(usage(0, 0))).toBe('It takes almost no space on disk.');
		expect(describeWhatDeletingFrees(undefined)).toBe(
			'The space it takes on disk is freed within about an hour.'
		);
	});

	it("says a store's or the database's size exactly, with when it was measured", () => {
		const now = time(1_700_000_000_000);
		expect(
			describeMeasuredSize({ onDisk: size(12 * MB), measuredAt: time(now - 5 * 60_000) }, now)
		).toBe('12 MB on disk, measured 5 minutes ago');
		expect(describeMeasuredSize(undefined, now)).toBe('Not measured yet');
	});
});
