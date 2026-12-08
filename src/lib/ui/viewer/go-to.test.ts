/**
 * The order `p` goes through the threads of earlier reviews in, the flag `F`
 * goes to next in a part, and what `F` says when it has none to go to.
 */
import { describe, expect, it } from 'vitest';
import { flagAfter, nextOpenThread, noFlagHereWords, type ReadingPlace } from './go-to.svelte.ts';

type Status = 'open' | 'changed' | 'resolved';
const thread = (id: number, status: Status) => ({ id, status });

describe('the next thread of an earlier review', () => {
	const threads = [
		thread(1, 'open'),
		thread(2, 'resolved'),
		thread(3, 'changed'),
		thread(4, 'open')
	];

	it('goes through the open ones in the order they were started, then back to the first', () => {
		expect(nextOpenThread(threads, false, undefined)).toEqual({
			next: thread(1, 'open'),
			backToFirst: false
		});
		expect(nextOpenThread(threads, false, 1)?.next.id).toBe(3);
		expect(nextOpenThread(threads, false, 3)?.next.id).toBe(4);
		expect(nextOpenThread(threads, false, 4)).toEqual({
			next: thread(1, 'open'),
			backToFirst: true
		});
	});

	it('takes those whose code changed first in the changes since', () => {
		expect(nextOpenThread(threads, true, undefined)?.next.id).toBe(3);
		expect(nextOpenThread(threads, true, 3)?.next.id).toBe(1);
		expect(nextOpenThread(threads, true, 4)).toEqual({
			next: thread(3, 'changed'),
			backToFirst: true
		});
	});

	it('starts again from the first when the last gone to is resolved since', () => {
		expect(nextOpenThread(threads, false, 2)).toEqual({
			next: thread(1, 'open'),
			backToFirst: false
		});
	});

	it('says nothing of going back when there is only one', () => {
		expect(nextOpenThread([thread(5, 'open')], false, 5)).toEqual({
			next: thread(5, 'open'),
			backToFirst: false
		});
	});

	it('finds none when every one is resolved', () => {
		expect(nextOpenThread([thread(1, 'resolved')], false, undefined)).toBeUndefined();
		expect(nextOpenThread([], true, undefined)).toBeUndefined();
	});
});

describe('the next flag in a part', () => {
	const placed = (id: number, place: ReadingPlace) => ({ flag: { id }, place });
	// Flags 4 and 2 are drawn under the same line; 7 further down.
	const same = [placed(2, [0, 1, 3]), placed(4, [0, 1, 3]), placed(7, [0, 2, 0])];

	it('is the first drawn at or after where the reader is', () => {
		expect(flagAfter(same, [0, -1, -1], undefined)?.flag.id).toBe(2);
		expect(flagAfter(same, [0, 1, 3], undefined)?.flag.id).toBe(2);
		expect(flagAfter(same, [0, 1, 4], undefined)?.flag.id).toBe(7);
		expect(flagAfter(same, [0, 3, 0], undefined)).toBeUndefined();
	});

	it('from a flag, is past it and past those drawn with it before it', () => {
		expect(flagAfter(same, [0, 1, 3], 2)?.flag.id).toBe(4);
		expect(flagAfter(same, [0, 1, 3], 4)?.flag.id).toBe(7);
		expect(flagAfter(same, [0, 1, 3], 7)).toBeUndefined();
	});

	it('from a flag not in the part, goes by where the reader is', () => {
		expect(flagAfter(same, [0, 1, 4], 9)?.flag.id).toBe(7);
	});
});

describe('what F says with no flag to go to', () => {
	it('says how to flag a line when there is none', () => {
		expect(noFlagHereWords([], 2)).toBe('No lines are flagged yet. Press f on a line to flag it.');
	});

	it('says where flags are that it cannot go to', () => {
		expect(noFlagHereWords([{ version: 1 }, { version: 2 }], 2)).toContain(
			'the changes since do not draw'
		);
		expect(noFlagHereWords([{ version: 1 }], 2)).toContain('an earlier version');
	});
});
