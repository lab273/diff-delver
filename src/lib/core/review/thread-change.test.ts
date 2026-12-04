import { describe, expect, it } from 'vitest';
import { tree, treeDiff } from '../../../../tests/support/tree-diffs.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { TreeChanges } from '../update/line-map.ts';
import { NO_TREE_CHANGES } from '../update/line-map.ts';
import type { CommentAnchor } from './draft-comment.ts';
import { threadChange, type ThreadChange } from './thread-change.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function on(file: string, first: number, last: number, side: Side = 'new'): CommentAnchor {
	return { path: path(file), side, first: lineNumberOf(first), last: lineNumberOf(last) };
}

function changes(
	before: Record<string, readonly string[]>,
	after: Record<string, readonly string[]>,
	options: Parameters<typeof treeDiff>[2] = {}
): TreeChanges {
	return { kind: 'diff', files: treeDiff(tree(before), tree(after), options) };
}

const numbered = (count: number): readonly string[] =>
	Array.from({ length: count }, (_, i) => `line ${String(i + 1)}`);

/** Each block as short text: `-5 line 5`, `+5 new`, ` 4:4 line 4`, or `… 2-3:2-3`. */
function drawn(change: ThreadChange): readonly string[] {
	if (change.kind !== 'changed') return [change.kind];
	return change.blocks.flatMap((block) => {
		if (block.kind === 'hidden') {
			return [
				`… ${String(block.old.first)}-${String(block.old.last)}:${String(block.new.first)}-${String(block.new.last)}`
			];
		}
		return block.lines.map((line) => {
			switch (line.kind) {
				case 'context':
					return ` ${String(line.old)}:${String(line.new)} ${line.text}`;
				case 'deleted':
					return `-${String(line.old)} ${line.text}`;
				case 'added':
					return `+${String(line.new)} ${line.text}`;
			}
		});
	});
}

describe("a thread's change", () => {
	it('draws its rewritten line against what replaced it, with a few lines around', () => {
		const before = numbered(20);
		const after = [...before.slice(0, 9), 'line 10, rewritten', ...before.slice(10)];
		expect(
			drawn(threadChange(on('a.ts', 10, 10), changes({ 'a.ts': before }, { 'a.ts': after })))
		).toEqual([
			' 7:7 line 7',
			' 8:8 line 8',
			' 9:9 line 9',
			'-10 line 10',
			'+10 line 10, rewritten',
			' 11:11 line 11',
			' 12:12 line 12',
			' 13:13 line 13'
		]);
	});

	it('folds away the unchanged lines of a long thread beside the change', () => {
		const before = numbered(40);
		const after = ['new top', ...before.slice(0, 19), 'changed', ...before.slice(20)];
		expect(
			drawn(threadChange(on('a.ts', 10, 30), changes({ 'a.ts': before }, { 'a.ts': after })))
		).toEqual([
			'… 10-16:11-17',
			' 17:18 line 17',
			' 18:19 line 18',
			' 19:20 line 19',
			'-20 line 20',
			'+21 changed',
			' 21:22 line 21',
			' 22:23 line 22',
			' 23:24 line 23',
			'… 24-30:25-31'
		]);
	});

	it('cuts a long hunk to the lines near the thread, with what replaced them', () => {
		const before = numbered(30);
		const after = before.map((line, i) => (i >= 4 && i < 26 ? `${line}, rewritten` : line));
		// git lists all 22 removed lines before the 22 that replace them.
		expect(
			drawn(threadChange(on('a.ts', 15, 15), changes({ 'a.ts': before }, { 'a.ts': after })))
		).toEqual([
			'-12 line 12',
			'-13 line 13',
			'-14 line 14',
			'-15 line 15',
			'-16 line 16',
			'-17 line 17',
			'-18 line 18',
			'+12 line 12, rewritten',
			'+13 line 13, rewritten',
			'+14 line 14, rewritten',
			'+15 line 15, rewritten',
			'+16 line 16, rewritten',
			'+17 line 17, rewritten',
			'+18 line 18, rewritten'
		]);
	});

	it('draws what replaced a thread early in a rewritten block', () => {
		const before = numbered(120);
		const after = before.map((line, i) => (i >= 99 && i < 109 ? `${line}, rewritten` : line));
		const change = drawn(
			threadChange(on('a.ts', 102, 102), changes({ 'a.ts': before }, { 'a.ts': after }))
		);
		expect(change).toEqual([
			' 99:99 line 99',
			'-100 line 100',
			'-101 line 101',
			'-102 line 102',
			'-103 line 103',
			'-104 line 104',
			'-105 line 105',
			'+100 line 100, rewritten',
			'+101 line 101, rewritten',
			'+102 line 102, rewritten',
			'+103 line 103, rewritten',
			'+104 line 104, rewritten',
			'+105 line 105, rewritten'
		]);
	});

	it('draws what replaced a thread when fewer lines replaced more', () => {
		const before = numbered(30);
		const after = [...before.slice(0, 9), 'one', 'two', ...before.slice(19)];
		const change = drawn(
			threadChange(on('a.ts', 19, 19), changes({ 'a.ts': before }, { 'a.ts': after }))
		);
		expect(change.filter((l) => l.startsWith('-'))).toEqual([
			'-16 line 16',
			'-17 line 17',
			'-18 line 18',
			'-19 line 19'
		]);
		expect(change.filter((l) => l.startsWith('+'))).toEqual(['+11 two']);
	});

	it('draws a deleted file as removed', () => {
		const before = numbered(5);
		expect(drawn(threadChange(on('a.ts', 2, 3), changes({ 'a.ts': before }, {})))).toEqual([
			'-1 line 1',
			'-2 line 2',
			'-3 line 3',
			'-4 line 4',
			'-5 line 5'
		]);
	});

	it('follows a renamed file by its earlier path', () => {
		const before = numbered(20);
		const after = [...before.slice(0, 4), 'line 5, rewritten', ...before.slice(5)];
		const change = threadChange(
			on('a.ts', 5, 5),
			changes({ 'a.ts': before }, { 'b.ts': after }, { renames: { 'a.ts': 'b.ts' } })
		);
		expect(drawn(change)).toContain('+5 line 5, rewritten');
	});

	it('says when git changed none of its lines', () => {
		const before = numbered(20);
		const after = [...before.slice(0, 17), 'changed far below', ...before.slice(18)];
		expect(threadChange(on('a.ts', 2, 4), changes({ 'a.ts': before }, { 'a.ts': after }))).toEqual({
			kind: 'same',
			side: 'new'
		});
		expect(threadChange(on('a.ts', 2, 4, 'old'), NO_TREE_CHANGES)).toEqual({
			kind: 'same',
			side: 'old'
		});
	});

	it('says when the trees cannot be compared', () => {
		expect(threadChange(on('a.ts', 2, 4), { kind: 'unrelated' })).toEqual({ kind: 'unrelated' });
	});
});
