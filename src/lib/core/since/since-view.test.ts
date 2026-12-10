import { describe, expect, it } from 'vitest';
import { parseRevision, type Revision } from '../revision.tiny.ts';
import { parseReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { Result } from '../result.ts';
import { diffOf, tree, treeDiff } from '../../../../tests/support/tree-diffs.ts';
import { assign } from '../diff/assign.ts';
import { initialState } from '../diff/state.ts';
import { EMPTY_UNIT_SET } from '../diff/unit-set.ts';
import { lineCountOf } from '../line-count.tiny.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { markReviewed } from '../review/mark-reviewed.ts';
import { NO_MARKS } from '../review/reviewed-marks.ts';
import { parseSectionId, type SectionId } from '../section-id.tiny.ts';
import { TreeLineMap } from '../update/line-map.ts';
import { frameOf, NO_PART_MARKS } from '../viewer/parts.ts';
import { partBlocks } from '../viewer/part-lines.ts';
import { gatherFolds } from '../viewer/gathered-folds.ts';
import { groupKeyId } from '../diff/slices.ts';
import { countInPart, searchedLines } from '../search/diff-search.ts';
import { parseSearchText } from '../search/search-text.tiny.ts';
import { sinceFiles, type SinceStart, type SourceMovement } from './since-files.ts';
import { sinceBlocks, type SinceBlock } from './since-lines.ts';
import {
	apartNote,
	describeSince,
	describeSinceHead,
	describeSinceStart,
	fileChangedSince,
	filesApart,
	isPutBackLine,
	nothingToTickNote,
	readSinceStartText,
	sameSinceStart,
	sincePartBlocks,
	sinceStartText,
	sinceUnits,
	threadsChangedSince,
	type SinceSaid
} from './since-view.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function section(text: string): SectionId {
	const parsed = parseSectionId(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

const numbered = (count: number): string[] =>
	Array.from({ length: count }, (_, i) => `line ${String(i + 1)}`);

/** How many added lines of a file's blocks are put back as they were, by the view's one rule. */
function putBackLines(since: {
	readonly file: Parameters<typeof isPutBackLine>[0];
	readonly blocks: readonly SinceBlock[];
}): number {
	return since.blocks
		.flatMap((b) => (b.kind === 'hunk' ? b.lines : []))
		.filter((l) => isPutBackLine(since.file, l)).length;
}

describe('where the changes since start', () => {
	it('is written in the address and read back', () => {
		const review = readSinceStartText('review-1');
		const version = readSinceStartText('version-12');
		expect(review).toEqual({ kind: 'review', review: 1 });
		expect(version).toEqual({ kind: 'version', version: 12 });
		if (review === undefined || version === undefined) return;
		expect(sinceStartText(review)).toBe('review-1');
		expect(sinceStartText(version)).toBe('version-12');
		expect(describeSinceStart(review)).toBe('review 1');
		expect(describeSinceStart(version)).toBe('version 12');
		expect(sameSinceStart(review, readSinceStartText('review-1'))).toBe(true);
		expect(sameSinceStart(review, version)).toBe(false);
		expect(sameSinceStart(undefined, undefined)).toBe(true);
		expect(sameSinceStart(review, undefined)).toBe(false);
	});

	it('reads nothing else', () => {
		for (const text of [
			'',
			'review-0',
			'review-01',
			'version-',
			'commit-1',
			'review-1 ',
			'Review-1'
		])
			expect(readSinceStartText(text)).toBeUndefined();
	});
});

/**
 * A file of 20 lines on main. Reviewed: lines 2 and 10 replaced. Now: line 2
 * put back as it was, line 10 as reviewed, line 15 replaced; `b.ts` added.
 */
function comparison() {
	const base = tree({ 'a.ts': numbered(20) });
	const reviewed = tree({ 'a.ts': numbered(20).with(1, 'reviewed 2').with(9, 'reviewed 10') });
	const now = tree({
		'a.ts': numbered(20).with(9, 'reviewed 10').with(14, 'now 15'),
		'b.ts': ['new 1', 'new 2']
	});
	const current = diffOf(base, now);
	const files = sinceFiles({
		compared: treeDiff(reviewed, now),
		headToHead: undefined,
		conflicted: new Set(),
		current
	});
	const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(base, reviewed) });
	const lines = files.map((file) => ({
		file,
		blocks: sinceBlocks(
			file.change,
			file.inDiff === undefined ? undefined : current.byPath.get(file.inDiff),
			map,
			lineCountOf(20)
		)
	}));
	return { current, lines };
}

describe('the changes since as a view', () => {
	it('counts only the current changes the comparison shows', () => {
		const { current, lines } = comparison();
		const units = sinceUnits(lines, current);
		expect(
			[...units.files].map(([p, f]) => [p, [...f.old.intervals], [...f.new.intervals], f.file])
		).toEqual([
			['a.ts', [{ first: 15, last: 15 }], [{ first: 15, last: 15 }], false],
			['b.ts', [], [{ first: 1, last: 2 }], false]
		]);
		const a = lines.find((l) => l.file.change.path === 'a.ts');
		// Line 2 put back as it was: its added line has nothing to tick; the earlier code is not counted.
		expect(a === undefined ? -1 : putBackLines(a)).toBe(1);

		const state = assign(current, initialState(current), [
			{ file: 'a.ts', section: 'alpha' },
			{ file: 'b.ts', section: 'beta' }
		]).state;
		const sections = [section('alpha'), section('beta'), section('gamma')];
		const whole = frameOf(current, state, NO_PART_MARKS, 'sections', sections);
		const since = frameOf(current, state, NO_PART_MARKS, 'sections', sections, undefined, units);
		expect(whole.overall.units).toBe(6);
		expect(since.overall.units).toBe(4);
		// Only the sections with changes since are listed.
		expect(since.groups.map((g) => g.key)).toEqual([
			{ kind: 'section', section: 'alpha' },
			{ kind: 'section', section: 'beta' }
		]);
		expect(since.groups[0]?.parts.map((p) => [p.added, p.removed, p.tally.units])).toEqual([
			[1, 1, 2]
		]);

		// Ticking alpha's part of a.ts marks lines 15 alone: line 10 was there before.
		const marked = markReviewed(
			current,
			state,
			NO_MARKS,
			{ kind: 'slice', group: { kind: 'section', section: section('alpha') }, path: path('a.ts') },
			true,
			'sections',
			undefined,
			units
		);
		if (!marked.ok) throw new Error(marked.error.kind);
		expect(marked.value.units).toBe(2);
		const nothing = markReviewed(
			current,
			state,
			NO_MARKS,
			{ kind: 'slice', group: { kind: 'section', section: section('alpha') }, path: path('a.ts') },
			true,
			'sections',
			undefined,
			EMPTY_UNIT_SET
		);
		expect(nothing.ok ? 'marked' : nothing.error.kind).toBe('NothingToMark');
	});

	it('shows apart, with its line, a file whose only change since is a line put back', () => {
		// Reviewed: lines 2 and 10 replaced. Now: line 2 put back as it was, line 10 as reviewed.
		const base = tree({ 'a.ts': numbered(20) });
		const reviewed = tree({ 'a.ts': numbered(20).with(1, 'reviewed 2').with(9, 'reviewed 10') });
		const now = tree({ 'a.ts': numbered(20).with(9, 'reviewed 10') });
		const current = diffOf(base, now);
		const files = sinceFiles({
			compared: treeDiff(reviewed, now),
			headToHead: undefined,
			conflicted: new Set(),
			current
		});
		const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(base, reviewed) });
		const lines = files.map((file) => ({
			file,
			blocks: sinceBlocks(file.change, current.byPath.get(path('a.ts')), map, lineCountOf(20))
		}));
		const units = sinceUnits(lines, current);
		// None of its changes since is one of the current version, so the view has no part of it.
		expect(units.files.size).toBe(0);
		const since = frameOf(
			current,
			initialState(current),
			NO_PART_MARKS,
			'sections',
			[],
			undefined,
			units
		);
		expect(since.files).toEqual([]);
		const shown = new Set(since.files.map((f) => f.file.file.path));
		const apart = filesApart(files, (p) => shown.has(p));
		expect(apart.untickable.map((f) => [f.change.path, f.putBack, f.added])).toEqual([
			['a.ts', false, 1]
		]);
		expect(apart.baseOnly).toEqual([]);
		const [a] = apart.untickable;
		if (a === undefined) throw new Error('no a.ts');
		expect(apartNote(a)).toBe(
			'The line marked “=” is put back as it was before these changes, so there is nothing to tick.'
		);
		// Its lines, drawn apart: the line put back, which has no change of the current version.
		expect(
			lines[0]?.blocks.flatMap((b) =>
				b.kind === 'hunk'
					? b.lines.flatMap((l) =>
							l.kind === 'context' ? [] : [[l.kind, l.line.text, l.unit === undefined]]
						)
					: []
			)
		).toEqual([
			['deleted', 'reviewed 2', true],
			['added', 'line 2', true]
		]);
	});

	/** The lines a file shown apart marks "=", from its blocks as the `since/file` route gives them. */
	function marksOf(
		file: Parameters<typeof isPutBackLine>[0],
		blocks: readonly SinceBlock[]
	): number {
		return blocks.reduce(
			(count, b) =>
				b.kind === 'hunk'
					? count +
						b.lines.filter((l) =>
							isPutBackLine(file, {
								kind: l.kind,
								unit: l.kind === 'context' ? undefined : (l.unit ?? null)
							})
						).length
					: count,
			0
		);
	}

	it('shows apart once a renamed file that puts back two lines, marking as many as it says', () => {
		// Reviewed: old.ts renamed to new.ts, lines 2, 5 and 12 replaced. Now: lines 2 and 5 put back.
		const renames = { renames: { 'old.ts': 'new.ts' } };
		const base = tree({ 'old.ts': numbered(20) });
		const reviewed = tree({
			'new.ts': numbered(20).with(1, 'mine 2').with(4, 'mine 5').with(11, 'mine 12')
		});
		const now = tree({ 'new.ts': numbered(20).with(11, 'mine 12') });
		const current = diffOf(base, now, renames);
		const files = sinceFiles({
			compared: treeDiff(reviewed, now),
			headToHead: undefined,
			conflicted: new Set(),
			current
		});
		const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(base, reviewed, renames) });
		const lines = files.map((file) => ({
			file,
			blocks: sinceBlocks(file.change, current.byPath.get(path('new.ts')), map, lineCountOf(20))
		}));
		const units = sinceUnits(lines, current);
		expect(units.files.size).toBe(0);
		const since = frameOf(
			current,
			initialState(current),
			NO_PART_MARKS,
			'sections',
			[],
			undefined,
			units
		);
		const shown = new Set(since.files.map((f) => f.file.file.path));
		const apart = filesApart(files, (p) => shown.has(p));
		expect(apart.untickable.map((f) => [f.change.path, f.inDiff, f.putBack, f.added])).toEqual([
			['new.ts', 'new.ts', false, 2]
		]);
		const [file] = apart.untickable;
		const blocks = lines[0]?.blocks;
		if (file === undefined || blocks === undefined) throw new Error('no new.ts');
		expect(marksOf(file, blocks)).toBe(file.added);
		expect(apartNote(file)).toBe(nothingToTickNote(2));
	});

	it('never calls the lines of a file compared head to head put back', () => {
		// The rebase conflicted on line 1; the author took the main branch's side.
		const headM = tree({ 'c.ts': numbered(10).with(0, 'author').with(7, 'mine 8') });
		const baseN = tree({ 'c.ts': numbered(10).with(0, 'upstream') });
		const headN = tree({ 'c.ts': numbered(10).with(0, 'upstream').with(7, 'mine 8') });
		const merged = tree({
			'c.ts': [
				...['<<<<<<<', 'author', '=======', 'upstream', '>>>>>>>'],
				...numbered(10).with(7, 'mine 8').slice(1)
			]
		});
		const current = diffOf(baseN, headN);
		const files = sinceFiles({
			compared: treeDiff(merged, headN),
			headToHead: treeDiff(headM, headN),
			conflicted: new Set([path('c.ts')]),
			current
		});
		const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(baseN, headM) });
		const lines = files.map((file) => ({
			file,
			blocks: sinceBlocks(file.change, current.byPath.get(path('c.ts')), map, lineCountOf(10))
		}));
		expect(sinceUnits(lines, current).files.size).toBe(0);
		const apart = filesApart(files, () => false);
		expect(apart.untickable.map((f) => [f.change.path, f.kind, f.putBack, f.added])).toEqual([
			['c.ts', 'conflicted', false, 1]
		]);
		const [file] = apart.untickable;
		const blocks = lines[0]?.blocks;
		if (file === undefined || blocks === undefined) throw new Error('no c.ts');
		expect(marksOf(file, blocks)).toBe(0);
		expect(apartNote(file)).toBe(
			'Compared as it was and is: the rebase changed lines close to the author’s. None of it is a change of this version to tick.'
		);
	});

	it('draws the main branch’s lines in a part compared head to head unmarked, ticking only the author’s', () => {
		// The rebase conflicted on line 1, where the author took the main branch's side; line 9 is new since.
		const headM = tree({ 'c.ts': numbered(10).with(0, 'author').with(7, 'mine 8') });
		const baseN = tree({ 'c.ts': numbered(10).with(0, 'upstream') });
		const headN = tree({
			'c.ts': numbered(10).with(0, 'upstream').with(7, 'mine 8').with(8, 'mine 9')
		});
		const merged = tree({
			'c.ts': [
				...['<<<<<<<', 'author', '=======', 'upstream', '>>>>>>>'],
				...numbered(10).with(7, 'mine 8').slice(1)
			]
		});
		const current = diffOf(baseN, headN);
		const files = sinceFiles({
			compared: treeDiff(merged, headN),
			headToHead: treeDiff(headM, headN),
			conflicted: new Set([path('c.ts')]),
			current
		});
		const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(baseN, headM) });
		const lines = files.map((file) => ({
			file,
			blocks: sinceBlocks(file.change, current.byPath.get(path('c.ts')), map, lineCountOf(10))
		}));
		const [c] = lines;
		const file = current.byPath.get(path('c.ts'));
		if (c === undefined || file === undefined) throw new Error('no c.ts');
		expect(c.file.kind).toBe('conflicted');
		expect(putBackLines(c)).toBe(0);
		const units = sinceUnits(lines, current);
		const state = assign(current, initialState(current), [
			{ file: 'c.ts', section: 'alpha' }
		]).state;
		const alpha = {
			group: { kind: 'section', section: section('alpha') },
			step: undefined
		} as const;
		const drawn = sincePartBlocks(c, file, alpha, state, 'sections', EMPTY_UNIT_SET, units, [
			section('alpha')
		]);
		expect(
			drawn.blocks.flatMap((b) =>
				b.kind === 'hunk'
					? b.lines.flatMap((l) =>
							l.kind === 'context'
								? []
								: [
										[
											l.line.text,
											l.home.kind,
											l.home.kind === 'here' && l.home.nothingToTick === 'put-back'
										]
									]
						)
					: []
			)
		).toEqual([
			// The author's earlier line and the main branch's that replaced it: the part's, unmarked.
			['author', 'here', false],
			['upstream', 'here', false],
			['line 9', 'here', false],
			['mine 9', 'here', false]
		]);
		expect(drawn.nothingToTick).toBe(0);
		// A tick marks line 9 replaced alone, both its sides: the one change of this version since.
		const marked = markReviewed(
			current,
			state,
			NO_MARKS,
			{ kind: 'slice', group: alpha.group, path: path('c.ts') },
			true,
			'sections',
			undefined,
			units
		);
		if (!marked.ok) throw new Error(marked.error.kind);
		expect(marked.value.units).toBe(2);
	});

	it('says why a file shown apart has nothing to tick', () => {
		const file = { kind: 'author', inDiff: 'a.ts', putBack: false, added: 2 } as const;
		expect(apartNote({ ...file, putBack: true, inDiff: null })).toBe(
			'Put back as it was before these changes: nothing to tick.'
		);
		expect(apartNote(file)).toBe(nothingToTickNote(2));
		// Only the author's own earlier code taken out.
		expect(apartNote({ ...file, added: 0 })).toBe('No change of this version to tick.');
		expect(nothingToTickNote(1)).toBe(
			'The line marked “=” is put back as it was before these changes, so there is nothing to tick.'
		);
		expect(nothingToTickNote(3)).toBe(
			'The 3 lines marked “=” are put back as they were before these changes, so there is nothing to tick.'
		);
		// Compared head to head: its lines changed since are the rebase's, none put back.
		expect(apartNote({ ...file, kind: 'conflicted' })).toBe(
			'Compared as it was and is: the rebase changed lines close to the author’s. None of it is a change of this version to tick.'
		);
		const added = { kind: 'added', unit: null } as const;
		expect(isPutBackLine(file, added)).toBe(true);
		expect(isPutBackLine({ ...file, kind: 'conflicted' }, added)).toBe(false);
		// Only the base changed it: its added lines are the main branch's.
		expect(isPutBackLine({ ...file, kind: 'base-only' }, added)).toBe(false);
		expect(isPutBackLine({ ...file, putBack: true }, added)).toBe(false);
		expect(isPutBackLine(file, { kind: 'added', unit: { side: 'new' } })).toBe(false);
		expect(isPutBackLine(file, { kind: 'deleted', unit: null })).toBe(false);
		// A file only the base changed is apart too, never as the author's.
		expect(
			filesApart(
				[file, { ...file, kind: 'base-only' }, { ...file, inDiff: 'b.ts' }],
				(p) => p === 'b.ts'
			)
		).toEqual({ untickable: [file], baseOnly: [{ ...file, kind: 'base-only' }] });
	});

	it('draws a part’s lines with each change at home where the current version reads it', () => {
		const { current, lines } = comparison();
		const a = lines.find((l) => l.file.change.path === 'a.ts');
		const file = current.byPath.get(path('a.ts'));
		if (a === undefined || file === undefined) throw new Error('no a.ts');
		// Line 15 replaced read in alpha; line 10 in beta.
		const state = assign(current, initialState(current), [
			{ file: 'a.ts', lines: '-15,+15', section: 'alpha' },
			{ file: 'a.ts', lines: '-10,+10', section: 'beta' }
		]).state;
		const alpha = {
			group: { kind: 'section', section: section('alpha') },
			step: undefined
		} as const;
		const units = sinceUnits(lines, current);
		const drawn = sincePartBlocks(a, file, alpha, state, 'sections', EMPTY_UNIT_SET, units, [
			section('alpha'),
			section('beta')
		]);
		const homes = drawn.blocks.flatMap((b) =>
			b.kind === 'hunk'
				? b.lines.flatMap((l) =>
						l.kind === 'context'
							? []
							: [
									[
										l.line.text,
										l.home.kind,
										l.home.kind === 'here' && l.home.nothingToTick === 'put-back'
									]
								]
					)
				: []
		);
		expect(homes).toEqual([
			// The earlier code and the line put back as it was: no change now, drawn as the part's.
			['reviewed 2', 'here', false],
			['line 2', 'here', true],
			['line 15', 'here', false],
			['now 15', 'here', false]
		]);
		expect(drawn.nothingToTick).toBe(1);
		// From beta, which the view does not show, they are alpha's, folded: drawn and counted once.
		const beta = { group: { kind: 'section', section: section('beta') }, step: undefined } as const;
		const fromBeta = sincePartBlocks(a, file, beta, state, 'sections', EMPTY_UNIT_SET, units, [
			section('alpha'),
			section('beta')
		]);
		expect(fromBeta.blocks.some((b) => b.kind === 'hunk')).toBe(false);
		expect(
			fromBeta.blocks.flatMap((b) =>
				b.kind === 'elsewhere'
					? b.lines.flatMap((l) => (l.kind === 'context' ? [] : [l.home.kind]))
					: []
			)
		).toEqual(['elsewhere', 'elsewhere', 'elsewhere', 'elsewhere']);
		// Folded whole, as in the whole diff: searched, ranked and opened as another place's hunk.
		expect(
			fromBeta.blocks.flatMap((b) => (b.kind === 'elsewhere' ? [b.within] : []))
		).not.toContain(true);
		// With none of its own lines, all it holds is one row, its changes named once.
		const rows = gatherFolds(
			fromBeta.blocks,
			(p) => groupKeyId(p.group),
			(l) => l.line.text
		);
		expect(rows.map((r) => [r.first, r.last, r.places.map((p) => groupKeyId(p.group))])).toEqual([
			[0, 3, ['section:alpha']]
		]);
		expect(fromBeta.nothingToTick).toBe(0);
	});

	it('is searched as it is drawn: the earlier code, not the lines only the whole diff shows', () => {
		const { current, lines } = comparison();
		const a = lines.find((l) => l.file.change.path === 'a.ts');
		const file = current.byPath.get(path('a.ts'));
		if (a === undefined || file === undefined) throw new Error('no a.ts');
		const state = assign(current, initialState(current), [
			{ file: 'a.ts', section: 'alpha' }
		]).state;
		const place = {
			group: { kind: 'section', section: section('alpha') },
			step: undefined
		} as const;
		const units = sinceUnits(lines, current);
		const since = searchedLines(
			sincePartBlocks(a, file, place, state, 'sections', EMPTY_UNIT_SET, units, [section('alpha')])
				.blocks
		);
		const whole = searchedLines(
			partBlocks(file, place, state, 'sections', EMPTY_UNIT_SET, undefined)
		);
		const count = (read: typeof since, text: string, changedOnly = false): number => {
			const query = parseSearchText(text);
			if (!query.ok) throw new Error(text);
			return countInPart({ path: 'a.ts', lines: read }, query.value, {
				matchCase: false,
				changedOnly
			});
		};
		// The earlier code is drawn, and so searched, in the view alone.
		expect([count(since, 'reviewed 2'), count(whole, 'reviewed 2')]).toEqual([1, 0]);
		// Line 10 changed before the review and not since: searched in the whole diff alone.
		expect([count(since, 'reviewed 10'), count(whole, 'reviewed 10')]).toEqual([0, 1]);
		// Changed lines only: the view's, "line 2" put back and "line 15" replaced, not its context.
		expect(count(since, 'line', true)).toBe(2);
		expect(count(since, 'line')).toBeGreaterThan(2);
	});

	it('gives the lines with nothing to tick to one part of a file split across sections', () => {
		const { current, lines } = comparison();
		const a = lines.find((l) => l.file.change.path === 'a.ts');
		const file = current.byPath.get(path('a.ts'));
		if (a === undefined || file === undefined) throw new Error('no a.ts');
		// Both parts have changes since: line 10's old side in beta is not one, so give beta line 15's old side.
		const state = assign(current, initialState(current), [
			{ file: 'a.ts', lines: '+15', section: 'alpha' },
			{ file: 'a.ts', lines: '-10,+10,-15', section: 'beta' }
		]).state;
		const units = sinceUnits(lines, current);
		const counts = [section('alpha'), section('beta')].map(
			(s) =>
				sincePartBlocks(
					a,
					file,
					{ group: { kind: 'section', section: s }, step: undefined },
					state,
					'sections',
					EMPTY_UNIT_SET,
					units,
					[section('alpha'), section('beta')]
				).nothingToTick
		);
		expect(counts).toEqual([1, 0]);
	});

	it('searches a change of a file split across sections once, in the part it is at home in', () => {
		const { current, lines } = comparison();
		const a = lines.find((l) => l.file.change.path === 'a.ts');
		const file = current.byPath.get(path('a.ts'));
		if (a === undefined || file === undefined) throw new Error('no a.ts');
		const state = assign(current, initialState(current), [
			{ file: 'a.ts', lines: '+15', section: 'alpha' },
			{ file: 'a.ts', lines: '-10,+10,-15', section: 'beta' }
		]).state;
		const units = sinceUnits(lines, current);
		const sections = [section('alpha'), section('beta')];
		const places = sections.map(
			(s) => ({ group: { kind: 'section', section: s }, step: undefined }) as const
		);
		const count = (read: ReturnType<typeof searchedLines>, text: string): number => {
			const query = parseSearchText(text);
			if (!query.ok) throw new Error(text);
			return countInPart({ path: 'a.ts', lines: read }, query.value, {
				matchCase: false,
				changedOnly: true
			});
		};
		const since = places.map((place) =>
			searchedLines(
				sincePartBlocks(a, file, place, state, 'sections', EMPTY_UNIT_SET, units, sections).blocks
			)
		);
		const whole = places.map((place) =>
			searchedLines(partBlocks(file, place, state, 'sections', EMPTY_UNIT_SET, undefined))
		);
		// Line 15 removed is beta's, drawn muted in alpha; the line replacing it is alpha's.
		for (const read of [since, whole]) {
			expect(read.map((r) => count(r, 'line 15'))).toEqual([0, 1]);
			expect(read.map((r) => count(r, 'now 15'))).toEqual([1, 0]);
		}
	});

	it('takes the file itself as changed when it was added, renamed or has no lines to compare', () => {
		const from = tree({ 'old.ts': numbered(5) });
		const [renamed] = treeDiff(from, tree({ 'new.ts': numbered(5) }), {
			renames: { 'old.ts': 'new.ts' }
		});
		const [edited] = treeDiff(from, tree({ 'old.ts': numbered(4) }));
		const [added] = treeDiff(tree({}), from);
		expect(renamed === undefined ? undefined : fileChangedSince(renamed)).toBe(true);
		expect(added === undefined ? undefined : fileChangedSince(added)).toBe(true);
		expect(edited === undefined ? undefined : fileChangedSince(edited)).toBe(false);
	});
});

describe('the head of the changes since', () => {
	const review: SinceStart = { kind: 'review', review: value(parseReviewNumber(1)) };
	const version: SinceStart = { kind: 'version', version: value(parseRevisionNumber(1)) };
	const main = 'main';

	it('says in one sentence how the source moved, how many files changed and whose comments’ code', () => {
		expect(
			describeSinceHead({
				start: review,
				movement: { kind: 'rebased' },
				base: revisionOf(main),
				movementWords: 'rebased onto main, then changed',
				authorFiles: 3,
				threadsChanged: 2
			})
		).toBe(
			'Since your review 1: rebased onto main, then changed. 3 files changed; the code of 2 of your comments changed.'
		);
		expect(
			describeSinceHead({
				start: version,
				movement: { kind: 'new-commits', baseMoved: false },
				base: undefined,
				movementWords: 'new commits',
				authorFiles: 1,
				threadsChanged: 1
			})
		).toBe('Since version 1: new commits. 1 file changed; the code of 1 of your comments changed.');
	});

	it('counts the comments whose code changed only from the latest finished review', () => {
		const latest = value(parseReviewNumber(2));
		const said: SinceSaid = {
			movement: { kind: 'rebased' },
			base: revisionOf(main),
			movementWords: 'rebased onto main, then changed',
			files: [{ kind: 'author' }, { kind: 'base-only' }]
		};
		const threads = [{ status: 'changed' }, { status: 'open' }, { status: 'changed' }];
		const fromLatest: SinceStart = { kind: 'review', review: latest };
		expect(threadsChangedSince(fromLatest, latest, said, threads)).toBe(2);
		expect(describeSince(fromLatest, latest, said, threads)).toBe(
			'Since your review 2: rebased onto main, then changed. 1 file changed; the code of 2 of your comments changed.'
		);
		// An earlier review, or a version: a thread's status says nothing of what changed since then.
		expect(threadsChangedSince(review, latest, said, threads)).toBe(0);
		expect(describeSince(review, latest, said, threads)).toBe(
			'Since your review 1: rebased onto main, then changed. 1 file changed.'
		);
		expect(threadsChangedSince(version, latest, said, threads)).toBe(0);
		expect(describeSince(version, null, said, threads)).toBe(
			'Since version 1: rebased onto main, then changed. 1 file changed.'
		);
		// Nothing of the author's changed: no comment's code is said to have.
		const onlyBase: SinceSaid = { ...said, files: [{ kind: 'base-only' }] };
		expect(threadsChangedSince(fromLatest, latest, onlyBase, threads)).toBe(0);
	});

	it('says plainly when only the base changed', () => {
		const only = (movement: SourceMovement, base: string | undefined) =>
			describeSinceHead({
				start: version,
				movement,
				base: base === undefined ? undefined : revisionOf(base),
				movementWords: '',
				authorFiles: 0,
				threadsChanged: 0
			});
		expect(only({ kind: 'rebased' }, 'main')).toBe(
			'Since version 1 only main changed: nothing of the author’s to review.'
		);
		expect(only({ kind: 'new-commits', baseMoved: true }, undefined)).toBe(
			'Since version 1 only the base changed: nothing of the author’s to review.'
		);
		expect(only({ kind: 'newer-commit' }, undefined)).toBe(
			'Since version 1 only the commit under the changes moved on: nothing of the author’s to review.'
		);
		expect(only({ kind: 'changed' }, undefined)).toBe(
			'Since version 1 nothing of the author’s changed.'
		);
	});
});

function revisionOf(text: string): Revision {
	const parsed = parseRevision(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function value<T>(result: Result<T, unknown>): T {
	if (!result.ok) throw new Error('not a value');
	return result.value;
}
