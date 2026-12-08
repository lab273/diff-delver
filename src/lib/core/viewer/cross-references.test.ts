import { describe, expect, it } from 'vitest';
import { syntheticDiff } from '../../../../tests/support/synthetic-diff.ts';
import { assign, type AssignRequest } from '../diff/assign.ts';
import { PATH_ORDER, placeId, type StepsOf } from '../diff/slices.ts';
import { initialState, type AssignmentState } from '../diff/state.ts';
import type { UnitSet } from '../diff/unit-set.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { parseOrderStep } from '../order-step.tiny.ts';
import { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { parseReviewNumber } from '../review-number.tiny.ts';
import { shownRepoPath } from '../shown-path.tiny.ts';
import {
	crossReferencesOf,
	describeNotShown,
	describeReference,
	type CrossReference
} from './cross-references.ts';

// src/app.ts: h1 is ctx 1, -2, -3, +2, +3, +4, ctx; h2 is ctx, +11, ctx.
// src/app.test.ts: +1..+4 (role test). assets/logo.png: binary.
const diff = syntheticDiff([
	{ path: 'assets/logo.png', change: 'binary' },
	{ path: 'src/app.test.ts', change: 'added', lines: 4 },
	{
		path: 'src/app.ts',
		change: 'modified',
		hunks: [
			{ gap: 0, lines: [' ', '-', '-', '+', '+', '+', ' '] },
			{ gap: 4, lines: [' ', '+', ' '] }
		]
	}
]);

function pathOf(text: string): RepoPath {
	const file = diff.files.find((f) => String(f.file.path) === text);
	if (file === undefined) throw new Error(`no file ${text}`);
	return file.file.path;
}

const after = (requests: readonly AssignRequest[]): AssignmentState =>
	assign(diff, initialState(diff), requests).state;

/** A set of units: for each path, its removed and added lines, and whether the file itself. */
function units(files: Record<string, { old?: RangeSet; new?: RangeSet; file?: boolean }>): UnitSet {
	return {
		files: new Map(
			Object.entries(files).map(([path, f]) => [
				pathOf(path),
				{ old: f.old ?? RangeSet.empty, new: f.new ?? RangeSet.empty, file: f.file ?? false }
			])
		)
	};
}

/** Each entry as `path side first-last @ place`. */
function shown(references: readonly CrossReference[]): readonly string[] {
	return references.map(
		(r) =>
			`${r.path} ${r.lines === undefined ? 'file' : `${r.lines.side} ${String(r.lines.first)}-${String(r.lines.last)}`} @ ${placeId(r.home)}`
	);
}

describe('a section’s cross-references', () => {
	const state = after([
		{ file: 'src/app.ts', lines: '-2..-3,+2', section: 'alpha' },
		{ file: 'src/app.ts', lines: '+3..+4,+11', section: 'beta' },
		{ file: 'src/app.test.ts', section: 'beta' },
		{ file: 'assets/logo.png', section: 'alpha' }
	]);

	it('lists runs by file, the file itself first, then removed and added lines', () => {
		const set = units({
			'src/app.ts': { old: RangeSet.of(2, 3), new: RangeSet.of(3, 4) },
			'assets/logo.png': { file: true }
		});
		expect(shown(crossReferencesOf(diff, state, 'sections', PATH_ORDER, set))).toEqual([
			'assets/logo.png file @ section:alpha',
			'src/app.ts old 2-3 @ section:alpha',
			'src/app.ts new 3-4 @ section:beta'
		]);
	});

	it('splits a run where the place its lines are read in changes', () => {
		const set = units({ 'src/app.ts': { new: RangeSet.of(2, 4) } });
		expect(shown(crossReferencesOf(diff, state, 'sections', PATH_ORDER, set))).toEqual([
			'src/app.ts new 2-2 @ section:alpha',
			'src/app.ts new 3-4 @ section:beta'
		]);
	});

	it('splits a run that is not contiguous', () => {
		const set = units({ 'src/app.ts': { new: RangeSet.of(3, 4).add(11) } });
		expect(shown(crossReferencesOf(diff, state, 'sections', PATH_ORDER, set))).toEqual([
			'src/app.ts new 3-4 @ section:beta',
			'src/app.ts new 11-11 @ section:beta'
		]);
	});

	it('names the Tests group with tests apart, and the step of a reading order', () => {
		const step = parseOrderStep(2);
		if (!step.ok) throw new Error('step');
		const steps: StepsOf = {
			stepOfLine: (section, _path, side, line) =>
				String(section) === 'beta' && side === 'new' && line === 4 ? step.value : undefined,
			stepOfFileUnit: () => undefined
		};
		const set = units({
			'src/app.test.ts': { new: RangeSet.of(1, 2) },
			'src/app.ts': { new: RangeSet.of(3, 4) }
		});
		expect(shown(crossReferencesOf(diff, state, 'tests-separate', steps, set))).toEqual([
			'src/app.test.ts new 1-2 @ tests:beta',
			'src/app.ts new 3-3 @ section:beta',
			'src/app.ts new 4-4 @ section:beta#2'
		]);
	});

	it('says a file’s lines, or the change to the file itself, in words', () => {
		const lines = (side: 'old' | 'new', first: number, last: number) => ({
			side,
			first: lineNumberOf(first),
			last: lineNumberOf(last)
		});
		const app = shownRepoPath(pathOf('src/app.ts'));
		expect(describeReference(app, lines('new', 40, 52))).toBe('src/app.ts, lines 40–52');
		expect(describeReference(app, lines('new', 12, 12))).toBe('src/app.ts, line 12');
		expect(describeReference(app, lines('old', 3, 5))).toBe('src/app.ts, removed lines 3–5');
		const [logo] = crossReferencesOf(
			diff,
			state,
			'sections',
			PATH_ORDER,
			units({ 'assets/logo.png': { file: true } })
		);
		expect(logo?.itself).toBe('changed, binary file');
		if (logo?.itself === undefined) throw new Error('no file itself');
		expect(describeReference(shownRepoPath(logo.path), logo.itself)).toBe(
			'assets/logo.png, changed, binary file'
		);
	});

	it('says why an entry is not a link, since what', () => {
		const review = parseReviewNumber(1);
		if (!review.ok) throw new Error('review');
		expect(describeNotShown({ kind: 'review', review: review.value })).toBe(
			': not among the changes since review 1'
		);
	});
});
