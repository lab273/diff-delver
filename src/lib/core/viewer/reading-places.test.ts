import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbitraryAssignScenario, marksFrom } from '../../../../tests/support/synthetic-diff.ts';
import { assign } from '../diff/assign.ts';
import type { ViewKind } from '../diff/slices.ts';
import { initialState } from '../diff/state.ts';
import { groupKeyId } from '../group-key-id.tiny.ts';
import { partIndexOf } from '../part-index.tiny.ts';
import { parseSectionId } from '../section-id.tiny.ts';
import { frameOf, needsReview, NO_PART_MARKS, sectionStoodFor, type Frame } from './parts.ts';
import {
	describeLeftToRead,
	nextUnreadPlace,
	summariesLeft,
	summariesWaiting,
	type ReadingPlace,
	type ToRead
} from './reading-places.ts';

const part = (at: number): ReadingPlace => ({ kind: 'part', at: partIndexOf(at) });
const summary = (group: number): ReadingPlace => ({ kind: 'summary', group });
const declarations = (group: number): ReadingPlace => ({ kind: 'declarations', group });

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
		expect(summariesLeft(read)).toEqual({ overview: false, summaries: 0, declarations: 0 });
		// Nothing waits: not the overview, not a summary.
		const done: ToRead = { ...fresh, waiting: [false, false, false, false] };
		expect(nextUnreadPlace(done)).toBeUndefined();
		expect(summariesLeft(done)).toEqual({ overview: false, summaries: 0, declarations: 0 });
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
		expect(summariesLeft(tests)).toEqual({ overview: false, summaries: 1, declarations: 0 });
	});

	it('keeps a summary waiting while its section’s tests wait, wherever it is shown', () => {
		const apart = (waiting: readonly boolean[]): ToRead => ({
			overviewUnread: false,
			groups: [
				{ first: 0, count: 1, section: 'app', unreadSummary: 'app' },
				{ first: 1, count: 1, section: 'docs', unreadSummary: 'docs' },
				{ first: 2, count: 1, section: 'app', unreadSummary: undefined }
			],
			waiting
		});
		expect(summariesWaiting(apart([false, false, true]))).toEqual([true, false, false]);
		expect(nextUnreadPlace(apart([false, false, true]), part(2))).toEqual(summary(0));
		expect(summariesWaiting(apart([false, true, false]))).toEqual([false, true, false]);
	});

	it('leaves the same summaries to read with tests apart as with their section', () => {
		const ids = ['alpha', 'beta'].map((text) => {
			const id = parseSectionId(text);
			if (!id.ok) throw new Error(text);
			return id.value;
		});
		const toRead = (frame: Frame): ToRead => {
			const listed = new Set(frame.groups.map((g) => groupKeyId(g.key)));
			let first = 0;
			return {
				overviewUnread: true,
				groups: frame.groups.map(({ key, parts }) => {
					const group = {
						first,
						count: parts.length,
						section: key.kind === 'section' || key.kind === 'tests' ? key.section : undefined,
						unreadSummary: sectionStoodFor(key, listed)
					};
					first += parts.length;
					return group;
				}),
				waiting: frame.groups.flatMap((g) => g.parts.map(needsReview))
			};
		};
		fc.assert(
			fc.property(
				arbitraryAssignScenario,
				fc.array(fc.boolean(), { minLength: 1, maxLength: 32 }),
				([diff, calls], flags) => {
					let state = initialState(diff);
					for (const call of calls) state = assign(diff, state, call).state;
					const marks = { ...NO_PART_MARKS, reviewed: marksFrom(diff, flags) };
					const left = (view: ViewKind): unknown =>
						summariesLeft(toRead(frameOf(diff, state, marks, view, ids)));
					expect(left('tests-separate')).toEqual(left('sections'));
				}
			),
			{ numRuns: 200 }
		);
	});

	it('stops on a group’s panel of Declarations changed after its summary, while its own parts wait', () => {
		const panels: ToRead = {
			overviewUnread: false,
			groups: [
				{ first: 0, count: 2, unreadSummary: 'app', unreadDeclarations: true },
				{ first: 2, count: 2, unreadSummary: undefined, unreadDeclarations: true }
			],
			waiting: [true, true, true, true]
		};
		expect(nextUnreadPlace(panels)).toEqual(summary(0));
		expect(nextUnreadPlace(panels, summary(0))).toEqual(declarations(0));
		expect(nextUnreadPlace(panels, declarations(0))).toEqual(part(0));
		// Finishing a section goes to the next one's panel, before its parts.
		expect(nextUnreadPlace(panels, part(1))).toEqual(declarations(1));
		expect(summariesLeft(panels)).toEqual({ overview: false, summaries: 1, declarations: 2 });
		// Once nothing of its group waits, a panel is passed over and not counted.
		const done: ToRead = { ...panels, waiting: [true, true, false, false] };
		expect(nextUnreadPlace(done, part(1))).toEqual(summary(0));
		expect(summariesLeft(done)).toEqual({ overview: false, summaries: 1, declarations: 1 });
	});

	it('says what is left with the agent’s writing apart from the changes', () => {
		expect(describeLeftToRead(12, summariesLeft(fresh))).toBe(
			'Left to read: 12 changes, the overview, 2 summaries'
		);
		expect(describeLeftToRead(1, { overview: false, summaries: 1, declarations: 0 })).toBe(
			'Left to read: 1 change, 1 summary'
		);
		expect(
			describeLeftToRead(12, { overview: false, summaries: 0, declarations: 0 })
		).toBeUndefined();
		expect(describeLeftToRead(41, { overview: false, summaries: 3, declarations: 2 })).toBe(
			'Left to read: 41 changes, 3 summaries, 2 lists of declarations'
		);
		expect(describeLeftToRead(0, { overview: false, summaries: 0, declarations: 1 })).toBe(
			'Left to read: 1 list of declarations'
		);
	});
});
