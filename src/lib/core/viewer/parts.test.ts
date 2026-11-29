import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	arbitraryAssignScenario,
	marksFrom,
	syntheticDiff
} from '../../../../tests/support/synthetic-diff.ts';
import { assign } from '../diff/assign.ts';
import { makeDiff, type Diff } from '../diff/diff.ts';
import { parseDiffTreeOutput } from '../diff/diff-tree-output.ts';
import { autoIgnore } from '../diff/auto-ignore.ts';
import { groupKeyId, type GroupKey, type ViewKind } from '../diff/slices.ts';
import { initialState, type AssignmentState } from '../diff/state.ts';
import { EMPTY_UNIT_SET } from '../diff/unit-set.ts';
import { reviewProgress } from '../review/progress.ts';
import { NO_MARKS } from '../review/reviewed-marks.ts';
import { parseSectionId, type SectionId } from '../section-id.tiny.ts';
import { frameOf, needsReview, type Frame, type PartMarks } from './parts.ts';

function id(text: string): SectionId {
	const parsed = parseSectionId(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

const NOTHING: PartMarks = { reviewed: NO_MARKS, fresh: EMPTY_UNIT_SET, unmarked: EMPTY_UNIT_SET };

const diff = syntheticDiff([
	{ path: 'assets/logo.png', change: 'binary' },
	{ path: 'pnpm-lock.yaml', change: 'added', lines: 3 },
	{
		path: 'src/app.ts',
		change: 'modified',
		hunks: [
			{ gap: 0, lines: [' ', '-', '-', '+', '+', '+', ' '] },
			{ gap: 4, lines: [' ', '+', ' '] }
		]
	}
]);

/** A diff from git's raw output and patch, as `git diff-tree` writes them. */
function rawDiff(raw: string, patch: string): Diff {
	const files = parseDiffTreeOutput(new TextEncoder().encode(`${raw}\0${patch}`));
	if (!files.ok) throw new Error(JSON.stringify(files.error));
	const diff = makeDiff(files.value);
	if (!diff.ok) throw new Error('duplicate path');
	return diff.value;
}

function named(key: GroupKey): string {
	return groupKeyId(key);
}

function shape(frame: Frame): unknown {
	return frame.groups.map((g) => [
		named(g.key),
		g.parts.map((p) => [p.file.file.path, p.change, p.added, p.removed, `${p.position}/${p.of}`])
	]);
}

describe('the frame', () => {
	it('lists every part under Not sorted yet when nothing is sorted, with the lockfile under Ignored', () => {
		const state = autoIgnore(diff, initialState(diff)).state;
		const frame = frameOf(diff, state, NOTHING, 'sections', []);
		expect(shape(frame)).toEqual([
			[
				'uncategorised',
				[
					['assets/logo.png', 'changed, binary file', 0, 0, '1/1'],
					['src/app.ts', 'changed', 4, 2, '1/1']
				]
			],
			['ignored', [['pnpm-lock.yaml', 'added', 3, 0, '1/1']]]
		]);
		expect(frame.groups[1]?.parts[0]?.ignored).toEqual([{ kind: 'stated', text: 'Lockfile' }]);
		// The image is one change, the change to the file itself.
		expect(frame.groups[0]?.parts[0]?.fileUnit).toBe('changed, binary file');
		expect(frame.overall.units).toBe(7);
		expect(frame.ignored.units).toBe(3);
		expect(frame.files.map((f) => [f.file.file.path, f.tally.units, f.ignored])).toEqual([
			['assets/logo.png', 1, 0],
			['pnpm-lock.yaml', 0, 3],
			['src/app.ts', 6, 0]
		]);
	});

	it('numbers a file split between groups, part 1 of 2 and 2 of 2, each naming the other', () => {
		const state = assign(diff, initialState(diff), [
			{ file: 'src/app.ts', lines: '-2..-3,+2', section: 'alpha' },
			{ file: 'assets/logo.png', section: 'ignored', reason: 'Re-exported by the build' }
		]).state;
		const frame = frameOf(diff, state, NOTHING, 'sections', [id('alpha'), id('empty')]);
		expect(shape(frame)).toEqual([
			['section:alpha', [['src/app.ts', 'changed', 1, 2, '1/2']]],
			// A section is listed even when nothing is in it.
			['section:empty', []],
			[
				'uncategorised',
				[
					['pnpm-lock.yaml', 'added', 3, 0, '1/1'],
					['src/app.ts', 'changed', 3, 0, '2/2']
				]
			],
			['ignored', [['assets/logo.png', 'changed, binary file', 0, 0, '1/1']]]
		]);
		expect(frame.groups[0]?.parts[0]?.others.map(named)).toEqual(['uncategorised']);
		expect(frame.groups[3]?.parts[0]?.ignored).toEqual([
			{ kind: 'agent', reason: 'Re-exported by the build' }
		]);
	});

	describe('with tests apart', () => {
		const tested = syntheticDiff([
			{ path: 'a.test.ts', change: 'added', lines: 2 },
			{ path: 'b.ts', change: 'added', lines: 4 },
			{ path: 'b.ts.snap', change: 'added', lines: 1 },
			{ path: 'c.test.ts', change: 'added', lines: 1 },
			{ path: 'z.ts', change: 'added', lines: 1 }
		]);
		const listed = (frame: Frame): unknown =>
			frame.groups.map((g) => [
				named(g.key),
				g.parts.map((p) => [p.file.file.path, p.tests ?? 'code'])
			]);
		const start = assign(tested, initialState(tested), [
			{ file: 'a.test.ts', role: 'test' },
			{ file: 'b.ts.snap', role: 'snapshot' },
			{ file: 'c.test.ts', role: 'test' }
		]).state;

		it('lists files that are all tests last in what is not sorted, and only then', () => {
			expect(listed(frameOf(tested, start, NOTHING, 'sections', []))).toEqual([
				[
					'uncategorised',
					[
						['a.test.ts', 'test'],
						['b.ts', 'code'],
						['b.ts.snap', 'snapshot'],
						['c.test.ts', 'test'],
						['z.ts', 'code']
					]
				]
			]);
			// A file with code and tests in it is code, so it stays among the code.
			const mixed = assign(tested, start, [{ file: 'b.ts', lines: '+1', role: 'test' }]).state;
			expect(listed(frameOf(tested, mixed, NOTHING, 'tests-separate', []))).toEqual([
				[
					'uncategorised',
					[
						['b.ts', 'code'],
						['z.ts', 'code'],
						['a.test.ts', 'test'],
						['b.ts.snap', 'snapshot'],
						['c.test.ts', 'test']
					]
				]
			]);
		});

		it('lifts each section’s tests after the sections, and lists no section they were all of', () => {
			const state = assign(tested, start, [
				{ file: 'a.test.ts', section: 'alpha' },
				{ file: 'b.ts', section: 'alpha' },
				{ file: 'b.ts', lines: '+1', section: 'alpha', role: 'test' },
				{ file: 'b.ts.snap', section: 'alpha' },
				{ file: 'c.test.ts', section: 'beta' },
				{ file: 'z.ts', section: 'ignored', reason: 'Generated' }
			]).state;
			const sections = [id('beta'), id('alpha'), id('empty')];
			const frame = frameOf(tested, state, NOTHING, 'tests-separate', sections);
			expect(listed(frame)).toEqual([
				['section:alpha', [['b.ts', 'code']]],
				// Empty in either view: still listed.
				['section:empty', []],
				['tests:beta', [['c.test.ts', 'test']]],
				[
					'tests:alpha',
					[
						['a.test.ts', 'test'],
						['b.ts', 'test'],
						['b.ts.snap', 'snapshot']
					]
				],
				['ignored', [['z.ts', 'code']]]
			]);
			expect(frame.hasTests).toBe(true);
			expect(frame.overall.units).toBe(
				frameOf(tested, state, NOTHING, 'sections', sections).overall.units
			);
		});

		it('calls a part of tests and snapshots a test, and says nothing of ignored ones', () => {
			const both = assign(tested, initialState(tested), [
				{ file: 'b.ts', lines: '+1', role: 'test' },
				{ file: 'b.ts', lines: '+2..+4', role: 'snapshot' }
			]).state;
			// The file's own change, its being added, is code.
			const whole = assign(tested, both, [{ file: 'b.ts', lines: 'file', role: 'snapshot' }]);
			const part = frameOf(tested, whole.state, NOTHING, 'sections', []).files[1]?.parts[0];
			expect(part?.tests).toBe('test');
			const ignored = assign(tested, start, [
				{ file: 'a.test.ts', section: 'ignored', reason: 'Recorded' },
				{ file: 'b.ts.snap', section: 'ignored', reason: 'Recorded' },
				{ file: 'c.test.ts', section: 'ignored', reason: 'Recorded' }
			]).state;
			const frame = frameOf(tested, ignored, NOTHING, 'sections', []);
			expect(frame.groups.flatMap((g) => g.parts.map((p) => p.tests))).toEqual([
				undefined,
				undefined,
				undefined,
				undefined,
				undefined
			]);
			expect(frame.hasTests).toBe(false);
		});
	});

	it('says in each part only what waits there, when a file’s lines and the change to the file itself are apart', () => {
		const run = syntheticDiff([
			{
				path: 'run.sh',
				change: 'modified',
				executable: true,
				hunks: [{ gap: 0, lines: [' ', '-', '+', ' '] }]
			}
		]);
		const parts = (state: AssignmentState) =>
			frameOf(run, state, NOTHING, 'sections', [id('alpha')]).groups.flatMap((g) =>
				g.parts.map((p) => [
					named(g.key),
					p.change,
					p.fileUnit,
					p.modeChange === undefined ? undefined : `${p.modeChange.from} ${p.modeChange.to}`,
					p.tally.units
				])
			);
		// The change of mode is said on its own, beside the words, so it is not missed.
		expect(parts(initialState(run))).toEqual([
			['uncategorised', 'changed', 'made executable', '100644 100755', 3]
		]);
		const apart = assign(run, initialState(run), [
			{ file: 'run.sh', lines: 'file', section: 'alpha' }
		]).state;
		expect(parts(apart)).toEqual([
			['section:alpha', '', 'made executable', '100644 100755', 1],
			['uncategorised', 'changed', undefined, undefined, 2]
		]);
	});

	it('says a change that is only one of mode once, beside the two modes', () => {
		const notes = rawDiff(
			':100664 100644 1111111111111111111111111111111111111111 2222222222222222222222222222222222222222 M\0notes.txt\0',
			'diff --git a/notes.txt b/notes.txt\nold mode 100664\nnew mode 100644\nindex 1111111..2222222\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-before\n+after\n'
		);
		const [part] = frameOf(notes, initialState(notes), NOTHING, 'sections', []).groups.flatMap(
			(g) => g.parts
		);
		// The page says "Mode changed 100664 to 100644" and "Its mode changed from 100664 to 100644.",
		// so neither the file-level unit's words nor the badge's repeat the modes.
		expect([part?.change, part?.fileUnit, part?.modeChange?.words]).toEqual([
			'changed',
			'',
			'mode changed'
		]);
	});

	it('counts what is new and what an update unmarked, and the unmarked only while unmarked', () => {
		const state = initialState(diff);
		const app = diff.files[2];
		if (app === undefined) throw new Error('src/app.ts');
		const every = marksFrom(diff, [true]);
		const marks: PartMarks = {
			reviewed: { files: new Map([...every.files].filter(([p]) => p !== app.file.path)) },
			fresh: { files: new Map([...every.files].filter(([p]) => p === app.file.path)) },
			unmarked: every
		};
		const parts = frameOf(diff, state, marks, 'sections', []).groups.flatMap((g) => g.parts);
		expect(parts.map((p) => [p.file.file.path, p.tally])).toEqual([
			['assets/logo.png', { units: 1, reviewed: 1, fresh: 0, unmarked: 0 }],
			['pnpm-lock.yaml', { units: 3, reviewed: 3, fresh: 0, unmarked: 0 }],
			['src/app.ts', { units: 6, reviewed: 0, fresh: 6, unmarked: 6 }]
		]);
		expect(parts.map(needsReview)).toEqual([false, false, true]);
	});

	it('agrees with the stored progress, and the by-file view with the groups, for any state and marks', () => {
		fc.assert(
			fc.property(
				arbitraryAssignScenario,
				fc.array(fc.boolean(), { minLength: 1, maxLength: 32 }),
				fc.constantFrom<ViewKind>('sections', 'tests-separate'),
				([d, calls], flags, view) => {
					let s = initialState(d);
					for (const call of calls) s = assign(d, s, call).state;
					const reviewed = marksFrom(d, flags);
					const marks: PartMarks = { reviewed, fresh: EMPTY_UNIT_SET, unmarked: EMPTY_UNIT_SET };
					const frame = frameOf(d, s, marks, view, [id('alpha'), id('beta')]);
					const progress = reviewProgress(d, s, reviewed, view, [id('alpha'), id('beta')]);
					expect([frame.overall.units, frame.overall.reviewed]).toEqual([
						progress.overall.units,
						progress.overall.reviewedUnits
					]);
					expect(frame.ignored.units).toBe(progress.ignored.units);
					// Every group's tally is its parts', and the progress's, in the same order.
					const withParts = frame.groups.filter((g) => g.parts.length > 0);
					expect(withParts.map((g) => [named(g.key), g.tally.units, g.tally.reviewed])).toEqual(
						[...progress.groups.values()].map((g) => [
							named(g.key),
							g.tally.units,
							g.tally.reviewedUnits
						])
					);
					// Each file once, in the diff's order, with the same parts as the groups hold.
					expect(frame.files.map((f) => f.file.file.path)).toEqual(d.files.map((f) => f.file.path));
					const byFile = frame.files.flatMap((f) =>
						f.parts.map((p) => `${named(p.group)} ${p.file.file.path}`)
					);
					const byGroup = frame.groups.flatMap((g) =>
						g.parts.map((p) => `${named(g.key)} ${p.file.file.path}`)
					);
					expect([...byFile].sort()).toEqual([...byGroup].sort());
					for (const f of frame.files) {
						expect(f.tally.units + f.ignored).toBe(d.byPath.get(f.file.file.path)?.unitCount);
						expect(f.tally.units).toBe(progress.files.get(f.file.file.path)?.tally.units);
					}
				}
			),
			{ numRuns: 100 }
		);
	});
});
