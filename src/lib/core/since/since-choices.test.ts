import { describe, expect, it } from 'vitest';
import { parseReviewNumber, type ReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '../revision-number.tiny.ts';
import { parseTimestamp, type Timestamp } from '../timestamp.tiny.ts';
import {
	describeSinceChoice,
	reviewUpdatedSince,
	sinceChoices,
	startOfChoice
} from './since-choices.ts';

function version(n: number): RevisionNumber {
	const parsed = parseRevisionNumber(n);
	if (!parsed.ok) throw new Error('bad version');
	return parsed.value;
}

function review(n: number): ReviewNumber {
	const parsed = parseReviewNumber(n);
	if (!parsed.ok) throw new Error('bad review');
	return parsed.value;
}

const HOUR = 3_600_000;
function at(hours: number): Timestamp {
	const parsed = parseTimestamp(hours * HOUR);
	if (!parsed.ok) throw new Error('bad time');
	return parsed.value;
}

const versions = [
	{ version: version(1), at: at(1) },
	{ version: version(2), at: at(5) },
	{ version: version(3), at: at(9) }
];
const reviews = [
	{ review: review(1), version: version(1), at: at(2) },
	{ review: review(2), version: version(1), at: at(3) },
	{ review: review(3), version: version(3), at: at(10) }
];

describe('sinceChoices', () => {
	it('lists the earlier versions and their reviews, newest first, each review before its version', () => {
		const choices = sinceChoices(versions, reviews, version(3));
		expect(choices.map(startOfChoice)).toEqual([
			{ kind: 'version', version: 2 },
			{ kind: 'review', review: 2 },
			{ kind: 'review', review: 1 },
			{ kind: 'version', version: 1 }
		]);
	});

	it('leaves out a review finished on the version shown, since nothing changed since it', () => {
		const choices = sinceChoices(versions, reviews, version(3));
		expect(choices.some((c) => c.kind === 'review' && c.review === 3)).toBe(false);
		expect(reviewUpdatedSince(choices, review(3))).toBeUndefined();
		expect(reviewUpdatedSince(choices, review(2))?.version).toBe(1);
		expect(reviewUpdatedSince(choices, null)).toBeUndefined();
	});

	it('offers nothing on the first version', () => {
		expect(sinceChoices(versions, reviews, version(1))).toEqual([]);
	});

	it('offers nothing on a version older than the current one, where nothing can be compared', () => {
		expect(sinceChoices(versions, reviews, version(2))).toEqual([]);
		expect(
			reviewUpdatedSince(sinceChoices(versions, reviews, version(2)), review(2))
		).toBeUndefined();
	});

	it('says when each was', () => {
		const [newest, latestReview] = sinceChoices(versions, reviews, version(3));
		if (newest === undefined || latestReview === undefined) throw new Error('no choices');
		expect(describeSinceChoice(newest, at(29))).toBe('Version 2, from 1 day ago');
		expect(describeSinceChoice(latestReview, at(5))).toBe(
			'Review 2, finished 2 hours ago on version 1'
		);
	});
});
