import { describe, expect, it } from 'vitest';
import { parseReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { SinceStart } from '../since/since-files.ts';
import { sideNames } from './side-names.ts';

function review(n: number): SinceStart {
	const parsed = parseReviewNumber(n);
	if (!parsed.ok) throw new Error('not a review number');
	return { kind: 'review', review: parsed.value };
}

function version(n: number): SinceStart {
	const parsed = parseRevisionNumber(n);
	if (!parsed.ok) throw new Error('not a version number');
	return { kind: 'version', version: parsed.value };
}

describe('sideNames', () => {
	it('calls the plain diff’s sides before and after', () => {
		expect(sideNames(undefined)).toEqual({
			old: {
				heading: 'Before',
				inSentence: 'before',
				line: 'Line before',
				change: 'Change before'
			},
			new: { heading: 'After', inSentence: 'after', line: 'Line after', change: 'Change after' }
		});
	});

	it('names the earlier side of the changes since a review by the review, and the other now', () => {
		expect(sideNames(review(1))).toEqual({
			old: {
				heading: 'Review 1',
				inSentence: 'in review 1',
				line: 'Line in review 1',
				change: 'Change in review 1'
			},
			new: { heading: 'Now', inSentence: 'now', line: 'Line now', change: 'Change now' }
		});
	});

	it('names the earlier side of the changes since a version by the version', () => {
		const names = sideNames(version(12));
		expect(names.old.heading).toBe('Version 12');
		expect(names.old.line).toBe('Line in version 12');
		expect(names.new.heading).toBe('Now');
	});
});
