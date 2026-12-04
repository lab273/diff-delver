import { describe, expect, it } from 'vitest';
import { unitCountOf } from '../unit-count.tiny.ts';
import { describeProgress, reviewState, shortNames } from './outline.ts';

describe('the outline', () => {
	it('says how much is reviewed, short and in full', () => {
		expect(describeProgress(0, 14)).toEqual({
			short: '0 of 14 reviewed',
			full: 'Not started: 14 changes to review'
		});
		expect(describeProgress(1000, 2000)).toEqual({
			short: '1,000 of 2,000 reviewed',
			full: '1,000 of 2,000 changes reviewed'
		});
		expect(describeProgress(1, 1)).toEqual({
			short: 'Everything reviewed',
			full: 'Everything reviewed: 1 change'
		});
		expect(describeProgress(0, 0).short).toBe('Nothing to review');
	});

	it('says what it counts in the changes since a review, never the whole review', () => {
		expect(describeProgress(4, 9, 'review 1')).toEqual({
			short: '4 of 9 changes since review 1 reviewed',
			full: '4 of 9 changes since review 1 reviewed'
		});
		expect(describeProgress(2, 2, 'version 1')).toEqual({
			short: 'Everything since version 1 reviewed',
			full: 'Everything changed since version 1 is reviewed: 2 changes'
		});
		expect(describeProgress(0, 0, 'review 1').short).toBe('Nothing to tick since review 1');
	});

	it('says how far something has got', () => {
		const tally = (reviewed: number, units: number) => ({
			units: unitCountOf(units),
			reviewed: unitCountOf(reviewed),
			fresh: unitCountOf(0),
			unmarked: unitCountOf(0)
		});
		expect(reviewState(tally(0, 3))).toBe('none');
		expect(reviewState(tally(1, 3))).toBe('part');
		expect(reviewState(tally(3, 3))).toBe('done');
		expect(reviewState(tally(0, 0))).toBe('none');
	});

	it('names files by as little of their path as tells them apart', () => {
		expect(shortNames(['src/cart.ts', 'src/price.ts', 'README'])).toEqual([
			'cart.ts',
			'price.ts',
			'README'
		]);
		expect(shortNames(['a/x/index.ts', 'b/x/index.ts', 'c.ts', 'index.ts'])).toEqual([
			'a/x/index.ts',
			'b/x/index.ts',
			'c.ts',
			'index.ts'
		]);
		// A file's other part is the same file.
		expect(shortNames(['src/cart.ts', 'src/cart.ts'])).toEqual(['cart.ts', 'cart.ts']);
	});
});
