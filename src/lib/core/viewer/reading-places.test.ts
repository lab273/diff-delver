import { describe, expect, it } from 'vitest';
import { parseSectionId } from '../section-id.tiny.ts';
import type { GroupKey } from '../diff/slices.ts';
import { partIndexOf } from '../part-index.tiny.ts';
import {
	describeLeftToRead,
	nextUnreadPlace,
	showsLookFor,
	summariesLeft,
	type ReadingPlace,
	type ToRead
} from './reading-places.ts';

const part = (at: number): ReadingPlace => ({ kind: 'part', at: partIndexOf(at) });
const summary = (group: number): ReadingPlace => ({ kind: 'summary', group });

/** Two sections of two parts each, both summaries and the overview unread. */
const fresh: ToRead = {
	overviewUnread: true,
	groups: [
		{ first: 0, count: 2, unreadSummary: 'app' },
		{ first: 2, count: 2, unreadSummary: 'docs' }
	],
	waiting: [true, true, true, true]
};

describe('the next unread place, with the agent’s writing', () => {
	it('reads the overview, then each section’s summary before its first part that waits', () => {
		expect(nextUnreadPlace(fresh)).toEqual({ kind: 'overview' });
		const read: ToRead = { ...fresh, overviewUnread: false };
		expect(nextUnreadPlace(read, { kind: 'overview' })).toEqual(summary(0));
		const first: ToRead = {
			...read,
			groups: [
				{ first: 0, count: 2, unreadSummary: undefined },
				{ first: 2, count: 2, unreadSummary: 'docs' }
			]
		};
		expect(nextUnreadPlace(first, summary(0))).toEqual(part(0));
		// From the last part of a section, its next section's summary comes first.
		expect(nextUnreadPlace(first, part(1))).toEqual(summary(1));
		expect(nextUnreadPlace({ ...first, waiting: [false, false, true, true] }, part(1))).toEqual(
			summary(1)
		);
	});

	it('passes over a summary once read, or once nothing it introduces waits', () => {
		const read: ToRead = {
			overviewUnread: false,
			groups: [
				{ first: 0, count: 2, unreadSummary: undefined },
				{ first: 2, count: 2, unreadSummary: 'docs' }
			],
			waiting: [true, false, false, false]
		};
		expect(nextUnreadPlace(read, part(0))).toEqual(part(0));
		expect(summariesLeft(read)).toEqual({ overview: false, summaries: 0 });
		// Nothing waits: not the overview, not a summary.
		const done: ToRead = { ...fresh, waiting: [false, false, false, false] };
		expect(nextUnreadPlace(done)).toBeUndefined();
		expect(summariesLeft(done)).toEqual({ overview: false, summaries: 0 });
	});

	it('goes round to a summary left behind, and counts a section and its tests’ summary once', () => {
		const tests: ToRead = {
			overviewUnread: false,
			groups: [
				{ first: 0, count: 1, unreadSummary: 'app' },
				{ first: 1, count: 1, unreadSummary: undefined },
				{ first: 2, count: 1, unreadSummary: 'app' }
			],
			waiting: [true, true, true]
		};
		expect(nextUnreadPlace(tests, part(1))).toEqual(summary(2));
		expect(nextUnreadPlace(tests, part(2))).toEqual(summary(0));
		expect(summariesLeft(tests)).toEqual({ overview: false, summaries: 1 });
	});

	it('says what is left with the agent’s writing apart from the changes', () => {
		expect(describeLeftToRead(12, summariesLeft(fresh))).toBe(
			'Left to read: 12 changes, the overview, 2 summaries'
		);
		expect(describeLeftToRead(1, { overview: false, summaries: 1 })).toBe(
			'Left to read: 1 change, 1 summary'
		);
		expect(describeLeftToRead(12, { overview: false, summaries: 0 })).toBeUndefined();
	});
});

describe('where what to look for in a section is shown', () => {
	const id = parseSectionId('app');
	if (!id.ok) throw new Error('app is a section id');
	const section: GroupKey = { kind: 'section', section: id.value };
	const tests: GroupKey = { kind: 'tests', section: id.value };

	it('is once: on the section, or on its tests when it has nothing else', () => {
		const shownOn = (parts: number, testParts: number | undefined): readonly string[] => {
			const groups = [
				{ key: section, parts: Array(parts).fill(0) },
				...(testParts === undefined ? [] : [{ key: tests, parts: Array(testParts).fill(0) }])
			];
			return groups.filter((g) => showsLookFor(groups, g.key)).map((g) => g.key.kind);
		};
		expect(shownOn(2, 1)).toEqual(['section']);
		expect(shownOn(0, 1)).toEqual(['tests']);
		expect(shownOn(0, undefined)).toEqual(['section']);
		expect(showsLookFor([], { kind: 'uncategorised' })).toBe(false);
	});
});
