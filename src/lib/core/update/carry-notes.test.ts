import { describe, expect, it } from 'vitest';
import { diffOf, tree, treeDiff, type Tree } from '../../../../tests/support/tree-diffs.ts';
import { parseAgentMarkdown } from '../agent-markdown.tiny.ts';
import { parseAgentNoteId } from '../agent-note-id.tiny.ts';
import { autoIgnore } from '../diff/auto-ignore.ts';
import { initialState } from '../diff/state.ts';
import { parseLineNumber } from '../line-number.tiny.ts';
import { parseRepoPath } from '../repo-path.tiny.ts';
import type { AgentNote, NoteState } from '../review/agent-note.ts';
import { NO_MARKS } from '../review/reviewed-marks.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { Side } from '../side.tiny.ts';
import { parseTimestamp } from '../timestamp.tiny.ts';
import { carryNotes } from './carry-notes.ts';

function value<T>(result: { ok: true; value: T } | { ok: false }): T {
	if (!result.ok) throw new Error('not parsed');
	return result.value;
}

function note(
	id: number,
	file: string,
	side: Side,
	first: number,
	last: number,
	state: NoteState = 'waiting'
): AgentNote {
	return {
		id: value(parseAgentNoteId(id)),
		version: value(parseRevisionNumber(1)),
		label: 'possible bug',
		anchor: {
			path: value(parseRepoPath(file)),
			side,
			first: value(parseLineNumber(first)),
			last: value(parseLineNumber(last))
		},
		text: value(parseAgentMarkdown(`Note ${String(id)}.`)),
		state,
		writtenAt: value(parseTimestamp(1_000))
	};
}

const numbered = (prefix: string, count: number): string[] =>
	Array.from({ length: count }, (_, i) => `${prefix} ${String(i + 1)}`);

/** The notes carried from base→head to base2→head2, as `[id, path, side, first, last]`. */
function carried(
	base: Tree,
	head: Tree,
	head2: Tree,
	notes: readonly AgentNote[],
	base2: Tree = base
) {
	const before = diffOf(base, head);
	return carryNotes(
		{
			previous: {
				diff: before,
				state: autoIgnore(before, initialState(before)).state,
				marks: NO_MARKS
			},
			diff: diffOf(base2, head2),
			heads: { kind: 'diff', files: treeDiff(head, head2) },
			bases: { kind: 'diff', files: treeDiff(base, base2) }
		},
		notes
	).map((c) => [
		Number(c.note.id),
		c.anchor.path,
		c.anchor.side,
		c.anchor.first,
		c.anchor.last,
		c.note.state
	]);
}

const BASE = tree({ 'app.ts': numbered('line', 30) });
// Lines 11 to 13 of the head are new, and line 21 of the base is gone.
const HEAD = tree({
	'app.ts': [
		...numbered('line', 10),
		'check a',
		'check b',
		'check c',
		...numbered('line', 30).slice(10, 20),
		...numbered('line', 30).slice(21)
	]
});

describe('carrying agent notes', () => {
	it('carries a note whose lines are unchanged to their new numbers, in its state', () => {
		const head2 = tree({ 'app.ts': ['top', ...(HEAD.get('app.ts') ?? [])] });
		expect(
			carried(BASE, HEAD, head2, [
				note(1, 'app.ts', 'new', 11, 13),
				note(2, 'app.ts', 'old', 21, 21, 'dismissed')
			])
		).toEqual([
			[1, 'app.ts', 'new', 12, 14, 'waiting'],
			[2, 'app.ts', 'old', 21, 21, 'dismissed']
		]);
	});

	it('leaves a note behind when one of its lines changed', () => {
		const lines = [...(HEAD.get('app.ts') ?? [])];
		lines[11] = 'check B';
		expect(
			carried(BASE, HEAD, tree({ 'app.ts': lines }), [note(1, 'app.ts', 'new', 11, 13)])
		).toEqual([]);
	});

	it('leaves a note behind when a line was added beside it, as when the author fixed it', () => {
		const lines = [...(HEAD.get('app.ts') ?? [])];
		lines.splice(13, 0, 'if (a === undefined) throw new Error("a");');
		expect(
			carried(BASE, HEAD, tree({ 'app.ts': lines }), [note(1, 'app.ts', 'new', 11, 13)])
		).toEqual([]);
	});

	it('carries one note and not another in the same file, by how near the edit is', () => {
		const lines = [...(HEAD.get('app.ts') ?? [])];
		lines.push('appended at the end');
		expect(
			carried(BASE, HEAD, tree({ 'app.ts': lines }), [
				note(1, 'app.ts', 'new', 11, 13),
				note(2, 'app.ts', 'new', 12, 12)
			])
		).toEqual([
			[1, 'app.ts', 'new', 11, 13, 'waiting'],
			[2, 'app.ts', 'new', 12, 12, 'waiting']
		]);
		// A line added at +16: three lines from +13, four from +12.
		lines.splice(15, 0, 'further down');
		expect(
			carried(BASE, HEAD, tree({ 'app.ts': lines }), [
				note(1, 'app.ts', 'new', 11, 13),
				note(2, 'app.ts', 'new', 12, 12)
			])
		).toEqual([[2, 'app.ts', 'new', 12, 12, 'waiting']]);
	});

	it('leaves a note behind when a line within its range changed, however far from its lines', () => {
		const base = tree({ 'app.ts': numbered('line', 30) });
		const lines = numbered('line', 30);
		// +11 and +12 are new, then base lines 11 to 20 unchanged, then +23 is new.
		const head = tree({
			'app.ts': [
				...lines.slice(0, 10),
				'check a',
				'check b',
				...lines.slice(10, 20),
				'tail a',
				...lines.slice(20)
			]
		});
		const notes = [note(1, 'app.ts', 'new', 11, 23)];
		const moved = tree({ 'app.ts': ['top', ...(head.get('app.ts') ?? [])] });
		expect(carried(base, head, moved, notes)).toEqual([[1, 'app.ts', 'new', 12, 24, 'waiting']]);
		// Base line 16 removed: five shown lines from +12 and from +23, but between them.
		const removed = tree({ 'app.ts': (head.get('app.ts') ?? []).filter((l) => l !== 'line 16') });
		expect(carried(base, head, removed, notes)).toEqual([]);
	});

	it('leaves a note behind when its lines are no longer changed', () => {
		const head2 = tree({ 'app.ts': [...(HEAD.get('app.ts') ?? [])] });
		const base2 = tree({ 'app.ts': [...(HEAD.get('app.ts') ?? [])] });
		expect(carried(BASE, HEAD, head2, [note(1, 'app.ts', 'new', 11, 13)], base2)).toEqual([]);
	});

	it('leaves a note behind on a file gone from the diff, and passes over one on no change lines', () => {
		const other = tree({ 'app.ts': numbered('line', 30), 'b.ts': ['b'] });
		expect(carried(BASE, HEAD, other, [note(1, 'app.ts', 'new', 11, 13)])).toEqual([]);
		expect(carried(BASE, HEAD, HEAD, [note(1, 'app.ts', 'new', 1, 2)])).toEqual([]);
	});

	it('follows a note into a renamed file', () => {
		const renamedBase = tree({ 'app.ts': numbered('line', 30) });
		const before = diffOf(renamedBase, HEAD);
		const head2 = tree({ 'main.ts': [...(HEAD.get('app.ts') ?? [])] });
		const after = diffOf(renamedBase, head2, { renames: { 'app.ts': 'main.ts' } });
		const out = carryNotes(
			{
				previous: {
					diff: before,
					state: autoIgnore(before, initialState(before)).state,
					marks: NO_MARKS
				},
				diff: after,
				heads: {
					kind: 'diff',
					files: treeDiff(HEAD, head2, { renames: { 'app.ts': 'main.ts' } })
				},
				bases: { kind: 'diff', files: [] }
			},
			[note(1, 'app.ts', 'new', 11, 13)]
		);
		expect(out.map((c) => [c.anchor.path, c.anchor.first, c.anchor.last])).toEqual([
			['main.ts', 11, 13]
		]);
	});
});
