import { describe, expect, it } from 'vitest';
import { parseReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { Result } from '../result.ts';
import { delveNotices, describeHidden, type DelveState } from './delve-notices.ts';

function sure<T, E>(result: Result<T, E>): T {
	if (!result.ok) throw new Error('This value should parse.');
	return result.value;
}

const USUAL: DelveState = {
	problem: false,
	daemon: 'same',
	asOf: undefined,
	newer: undefined,
	closed: false,
	changed: undefined,
	nothingLeft: false,
	commentsOff: false,
	checkFailed: false,
	leftOut: 0
};

const words = (state: Partial<DelveState>): string[] =>
	delveNotices({ ...USUAL, ...state }).map((notice) => notice.words);

describe('the notices of a Delve', () => {
	it('are none when all is as usual', () => {
		expect(words({})).toEqual([]);
	});

	it('say what changed in a few words', () => {
		expect(words({ changed: { files: 1, pullRequest: false } })).toEqual(['1 file changed']);
		expect(words({ changed: { files: 1200, pullRequest: false } })).toEqual([
			'1,200 files changed'
		]);
		expect(words({ changed: { files: 0, pullRequest: false } })).toEqual([
			'Your files have changed'
		]);
		expect(words({ changed: { files: 2, pullRequest: true } })).toEqual([
			'The pull request has changed'
		]);
		expect(words({ leftOut: 2 })).toEqual(['2 files left out']);
	});

	it('give one notice of the Delve’s own state, the one that stands for the rest', () => {
		const newer = sure(parseRevisionNumber(3));
		const asOf = sure(parseReviewNumber(1));
		const changed = { files: 1, pullRequest: false };
		expect(words({ asOf, newer, closed: true, changed })).toEqual(['As of review 1']);
		expect(words({ newer, closed: true, changed })).toEqual(['Version 3 is newer']);
		expect(words({ closed: true, changed })).toEqual(['This Delve is closed']);
		expect(words({ nothingLeft: true })).toEqual(['Nothing left to review']);
		// A check that failed says nothing new of a Delve whose state is already said.
		expect(words({ closed: true, checkFailed: true })).toEqual(['This Delve is closed']);
		expect(words({ checkFailed: true })).toEqual(['Could not check for changes']);
	});

	it('put what matters most first', () => {
		expect(
			words({
				problem: true,
				daemon: 'restarted',
				changed: { files: 2, pullRequest: false },
				commentsOff: true,
				leftOut: 1
			})
		).toEqual([
			'That did not work',
			'diff delver was restarted',
			'2 files changed',
			'Comments are off',
			'1 file left out'
		]);
	});
});

describe('what View hides', () => {
	it('is said in words, and nothing when nothing is hidden', () => {
		expect(describeHidden({ reviewed: false, whiteSpace: false, notes: false })).toBeUndefined();
		expect(describeHidden({ reviewed: true, whiteSpace: true, notes: true })).toBe(
			'showing only what you have not reviewed, white-space changes hidden, agent notes hidden'
		);
	});
});
