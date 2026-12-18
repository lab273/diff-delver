import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { diffOf, tree, treeDiff, type Tree } from '../../../../tests/support/tree-diffs.ts';
import { parseBaseRef, type BaseRef } from '../base-ref.tiny.ts';
import { filesTouching, type FileDiff } from '../diff/file-diff.ts';
import { lineCountOf } from '../line-count.tiny.ts';
import { encodePathText } from '../path-bytes.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { TreeLineMap } from '../update/line-map.ts';
import { readMergeTreeOutput } from './merge-tree-output.ts';
import { parsePullRequestUrl } from '../github/pull-request.ts';
import { parsePullRequestTitle } from '../github/pull-request-title.tiny.ts';
import type { ReportSource } from '../reports/report.ts';
import { parseRevision, type Revision } from '../revision.tiny.ts';
import {
	baseNameOf,
	describeBaseOnly,
	describeMovement,
	isUncommitted,
	movementOf,
	sinceFiles,
	touchedPaths,
	type SinceFile
} from './since-files.ts';
import { sinceBlocks, type SinceLine } from './since-lines.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function revision(text: string): Revision {
	const parsed = parseRevision(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function baseRef(text: string): BaseRef {
	const parsed = parseBaseRef(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

const TREE = 'a'.repeat(40);

function output(...fields: readonly (string | Uint8Array)[]): Uint8Array {
	const parts = fields.map((f) => (typeof f === 'string' ? new TextEncoder().encode(f) : f));
	const bytes: number[] = [];
	for (const part of parts) bytes.push(...part, 0);
	return Uint8Array.from(bytes);
}

describe("merge-tree's output", () => {
	it('reads a clean merge as its tree and no conflicts', () => {
		const read = readMergeTreeOutput(output(TREE));
		expect(read).toEqual({ ok: true, value: { tree: TREE, conflicted: new Set() } });
	});

	it('reads each conflicted path once, whatever its bytes', () => {
		const odd = Uint8Array.from([0x61, 0xff, 0x2e, 0x74, 0x73]);
		const read = readMergeTreeOutput(output(TREE, 'src/a.ts', odd, 'src/a.ts'));
		if (!read.ok) throw new Error(read.error.detail);
		expect([...read.value.conflicted].map((p) => [...encodePathText(p)])).toEqual([
			[...new TextEncoder().encode('src/a.ts')],
			[...odd]
		]);
	});

	it('refuses what is not its shape', () => {
		expect(readMergeTreeOutput(new Uint8Array()).ok).toBe(false);
		expect(readMergeTreeOutput(new TextEncoder().encode(TREE)).ok).toBe(false);
		expect(readMergeTreeOutput(output('not a tree')).ok).toBe(false);
	});
});

const numbered = (count: number, label = 'line'): string[] =>
	Array.from({ length: count }, (_, i) => `${label} ${String(i + 1)}`);

function kinds(files: readonly SinceFile[]): readonly (readonly [string, string, boolean])[] {
	return files.map((f) => [f.change.path, f.kind, f.putBack] as const);
}

describe('the files changed since a review', () => {
	const base = tree({ 'a.ts': numbered(10), 'b.ts': numbered(10), 'c.ts': numbered(3) });

	it('takes every file head to head when the base is the same', () => {
		const headM = tree({ ...Object.fromEntries(base), 'a.ts': ['changed', ...numbered(9)] });
		const headN = tree({
			...Object.fromEntries(base),
			'a.ts': ['changed again', ...numbered(9)],
			'b.ts': ['new', ...numbered(10)]
		});
		const files = sinceFiles({
			compared: treeDiff(headM, headN),
			headToHead: undefined,
			conflicted: new Set(),
			current: diffOf(base, headN)
		});
		expect(kinds(files)).toEqual([
			['a.ts', 'author', false],
			['b.ts', 'author', false]
		]);
		expect(files.map((f) => [f.inDiff, f.oldTree])).toEqual([
			['a.ts', 'earlier-head'],
			['b.ts', 'earlier-head']
		]);
	});

	it('says a file put back as it was on the main branch is no change now', () => {
		const headM = tree({ ...Object.fromEntries(base), 'c.ts': ['changed', 'line 2', 'line 3'] });
		const files = sinceFiles({
			compared: treeDiff(headM, base),
			headToHead: undefined,
			conflicted: new Set(),
			current: diffOf(base, base)
		});
		expect(files.map((f) => [f.change.path, f.putBack, f.inDiff])).toEqual([
			['c.ts', true, undefined]
		]);
	});

	it('puts conflicted files head to head and the base-only ones apart after a rebase', () => {
		const headM = tree({
			...Object.fromEntries(base),
			'a.ts': ['author', ...numbered(9)],
			'c.ts': ['author', 'line 2', 'line 3']
		});
		const baseN = tree({
			...Object.fromEntries(base),
			'b.ts': ['upstream', ...numbered(10)],
			'c.ts': ['upstream', 'line 2', 'line 3']
		});
		// The author resolved c.ts and changed a.ts again; b.ts came from the base.
		const headN = tree({
			...Object.fromEntries(baseN),
			'a.ts': ['author again', ...numbered(9)],
			'c.ts': ['both', 'line 2', 'line 3']
		});
		const merged = tree({
			...Object.fromEntries(headM),
			'b.ts': ['upstream', ...numbered(10)],
			'c.ts': ['<<<<<<<', 'author', '=======', 'upstream', '>>>>>>>', 'line 2', 'line 3']
		});
		const files = sinceFiles({
			compared: treeDiff(merged, headN),
			headToHead: treeDiff(headM, headN),
			conflicted: new Set([path('c.ts')]),
			current: diffOf(baseN, headN)
		});
		expect(kinds(files)).toEqual([
			['a.ts', 'author', false],
			['b.ts', 'base-only', false],
			['c.ts', 'conflicted', false]
		]);
		expect(files.map((f) => f.oldTree)).toEqual(['merged', 'earlier-head', 'earlier-head']);
	});

	it('keeps both paths of a rename to limit a diff by', () => {
		const from = tree({ 'old.ts': numbered(5) });
		const to = tree({ 'new.ts': numbered(5) });
		const renamed = treeDiff(from, to, { renames: { 'old.ts': 'new.ts' } });
		const paths = touchedPaths([renamed]);
		expect([...paths].toSorted()).toEqual(['new.ts', 'old.ts']);
		expect(filesTouching(renamed, new Set([path('old.ts')]))).toHaveLength(1);
		expect(filesTouching(renamed, new Set([path('other.ts')]))).toHaveLength(0);
	});

	it('lists every file exactly once, as the author’s, conflicted or base-only', () => {
		const names = ['a.ts', 'b.ts', 'c.ts', 'd.ts'];
		const content = fc.constantFrom<readonly string[] | undefined>(
			undefined,
			['one'],
			['two'],
			['one', 'two']
		);
		const arbTree = fc
			.array(content, { minLength: names.length, maxLength: names.length })
			.map((contents): Tree => {
				const entries: [string, readonly string[]][] = [];
				contents.forEach((c, i) => {
					const name = names[i];
					if (c !== undefined && name !== undefined) entries.push([name, c]);
				});
				return new Map(entries);
			});
		fc.assert(
			fc.property(
				arbTree,
				arbTree,
				arbTree,
				arbTree,
				fc.subarray(names),
				(headM, merged, baseN, headN, conflictedNames) => {
					const conflicted = new Set(conflictedNames.map(path));
					const headToHead = treeDiff(headM, headN);
					const files = sinceFiles({
						compared: treeDiff(merged, headN),
						headToHead,
						conflicted,
						current: diffOf(baseN, headN)
					});
					const listed = files.map((f) => f.change.path);
					expect(new Set(listed).size).toBe(listed.length);
					for (const f of files) {
						expect(f.kind === 'conflicted').toBe(conflicted.has(f.change.path));
						if (f.kind === 'base-only') expect(f.putBack).toBe(false);
					}
					// Every file the heads differ in is listed, unless its conflict left nothing to draw.
					for (const h of headToHead) expect(listed).toContain(h.path);
					// A file the author changed that did not conflict is the author's.
					for (const c of treeDiff(merged, headN)) {
						if (!conflicted.has(c.path)) {
							expect(files.find((f) => f.change.path === c.path)?.kind).toBe('author');
						}
					}
				}
			)
		);
	});
});

describe('how the source moved', () => {
	it('says new commits when the earlier work is in the new history', () => {
		expect(movementOf(true, 'descends', false)).toEqual({ kind: 'new-commits', baseMoved: false });
		expect(movementOf(false, 'descends', false)).toEqual({ kind: 'new-commits', baseMoved: true });
	});

	it('says rebased when the base moved and the history did not carry the work over', () => {
		expect(movementOf(false, 'other', false)).toEqual({ kind: 'rebased' });
		expect(movementOf(false, 'unknown', false)).toEqual({ kind: 'rebased' });
	});

	it('says uncommitted changes are on a newer commit when their base moved, however it did', () => {
		expect(movementOf(false, 'descends', true)).toEqual({ kind: 'newer-commit' });
		expect(movementOf(false, 'other', true)).toEqual({ kind: 'newer-commit' });
		expect(movementOf(true, 'descends', true)).toEqual({ kind: 'changed' });
	});

	it('says only that it changed otherwise', () => {
		expect(movementOf(true, 'other', false)).toEqual({ kind: 'changed' });
		expect(movementOf(true, 'same', false)).toEqual({ kind: 'changed' });
		expect(movementOf(true, 'unknown', false)).toEqual({ kind: 'changed' });
	});

	it('names the base by the ref kept with the version, whatever the source says', () => {
		const range = (from: string): ReportSource => ({
			kind: 'git',
			spec: { kind: 'range', from: revision(from), to: revision('HEAD') },
			run: undefined
		});
		// A branch typed bare that reads like a commit id: git took the branch, and so does the name.
		expect(baseNameOf(range('cafe123'), baseRef('refs/heads/cafe123'))).toBe('cafe123');
		expect(baseNameOf(range('origin/main'), baseRef('refs/remotes/origin/main'))).toBe(
			'origin/main'
		);
		expect(baseNameOf(range('v1'), baseRef('refs/tags/v1'))).toBe('v1');
		expect(baseNameOf(range('HEAD'), baseRef('refs/heads/HEAD'))).toBe('the local branch HEAD');
		const pullRequest = parsePullRequestUrl('https://github.com/acme/shop/pull/12');
		if (!pullRequest.ok) throw new Error('not a pull request');
		const github: ReportSource = {
			kind: 'github',
			pullRequest: pullRequest.value,
			status: 'open',
			title: (() => {
				const title = parsePullRequestTitle('Add prices');
				if (!title.ok) throw new Error('not a title');
				return title.value;
			})(),
			description: undefined
		};
		expect(baseNameOf(github, undefined)).toBeUndefined();
		expect(baseNameOf(github, baseRef('refs/heads/release/2.0'))).toBe('release/2.0');
	});

	it('names the base where a range written without a kept ref names it as a branch, and nothing else', () => {
		const range = (from: string): ReportSource => ({
			kind: 'git',
			spec: { kind: 'range', from: revision(from), to: revision('HEAD') },
			run: undefined
		});
		expect(baseNameOf(range('main'), undefined)).toBe('main');
		expect(baseNameOf(range('origin/main'), undefined)).toBe('origin/main');
		// A full ref name, as the start that opens a branch compared with the main branch gives it,
		// by the rule the Delve's title follows.
		expect(baseNameOf(range('refs/heads/main'), undefined)).toBe('main');
		expect(baseNameOf(range('refs/remotes/origin/main'), undefined)).toBe('origin/main');
		expect(baseNameOf(range('refs/tags/v1'), undefined)).toBe('v1');
		// A branch named like a commit id is still a branch, named as the title names it.
		expect(baseNameOf(range('refs/heads/cafe1234'), undefined)).toBe('cafe1234');
		expect(baseNameOf(range('refs/heads/HEAD'), undefined)).toBe('the local branch HEAD');
		expect(baseNameOf(range('cafe1234'), undefined)).toBeUndefined();
		expect(
			baseNameOf(range('0123456789abcdef0123456789abcdef01234567'), undefined)
		).toBeUndefined();
		expect(baseNameOf(range('HEAD'), undefined)).toBeUndefined();
		expect(baseNameOf(range('HEAD~2'), undefined)).toBeUndefined();
		expect(baseNameOf(range('0123abc'), undefined)).toBeUndefined();
		expect(
			baseNameOf({ kind: 'git', spec: { kind: 'working-tree' }, run: undefined }, undefined)
		).toBeUndefined();
		expect(isUncommitted({ kind: 'git', spec: { kind: 'working-tree' }, run: undefined })).toBe(
			true
		);
		expect(isUncommitted({ kind: 'git', spec: { kind: 'staged' }, run: undefined })).toBe(true);
		expect(isUncommitted(range('main'))).toBe(false);
	});

	it('puts it in words, naming the base where it is known', () => {
		const main = revision('main');
		expect(describeMovement({ kind: 'rebased' }, true, main)).toBe(
			'rebased onto main, then changed'
		);
		expect(describeMovement({ kind: 'rebased' }, false, main)).toBe('rebased onto main');
		expect(describeMovement({ kind: 'rebased' }, true, undefined)).toBe(
			'rebased onto a newer base, then changed'
		);
		expect(describeMovement({ kind: 'new-commits', baseMoved: false }, true, main)).toBe(
			'new commits'
		);
		expect(describeMovement({ kind: 'new-commits', baseMoved: true }, true, main)).toBe(
			'main merged in, then changed'
		);
		expect(describeMovement({ kind: 'new-commits', baseMoved: true }, false, undefined)).toBe(
			'a newer base merged in'
		);
		expect(describeMovement({ kind: 'newer-commit' }, true, undefined)).toBe(
			'on a newer commit, then changed'
		);
		expect(describeMovement({ kind: 'newer-commit' }, false, undefined)).toBe('on a newer commit');
		expect(describeMovement({ kind: 'changed' }, true, main)).toBe('changed');
	});

	it('says what changed the files only the base changed, in the line that folds them away', () => {
		const main = revision('main');
		expect(describeBaseOnly({ kind: 'rebased' }, 4, main)).toBe(
			'Changed only by the rebase onto main (4 files)'
		);
		expect(describeBaseOnly({ kind: 'rebased' }, 4, undefined)).toBe(
			'Changed only by the rebase onto a newer base (4 files)'
		);
		expect(describeBaseOnly({ kind: 'new-commits', baseMoved: true }, 1, main)).toBe(
			'Changed only by merging main in (1 file)'
		);
		expect(describeBaseOnly({ kind: 'new-commits', baseMoved: false }, 2, main)).toBe(
			'Changed only by the commits under the changes (2 files)'
		);
		expect(describeBaseOnly({ kind: 'newer-commit' }, 3, undefined)).toBe(
			'Changed only by the commits under the changes (3 files)'
		);
		expect(describeBaseOnly({ kind: 'changed' }, 1, undefined)).toBe(
			'Changed only by the commits under the changes (1 file)'
		);
	});
});

function changeOf(from: Tree, to: Tree): FileDiff {
	const [file] = treeDiff(from, to);
	if (file === undefined) throw new Error('no change');
	return file;
}

function changeLines(blocks: ReturnType<typeof sinceBlocks>): readonly SinceLine[] {
	return blocks.flatMap((b) =>
		b.kind === 'hunk' ? b.lines.filter((l) => l.kind !== 'context') : []
	);
}

describe("a file's lines since a review", () => {
	it('ties each changed line to the current change it is, and none to a line put back', () => {
		const baseN = tree({ 'a.ts': numbered(20) });
		// Reviewed: line 2 replaced. Now: line 2 put back, line 15 replaced.
		const old = tree({ 'a.ts': numbered(20).with(1, 'reviewed') });
		const headN = tree({ 'a.ts': numbered(20).with(14, 'now') });
		const current = diffOf(baseN, headN).byPath.get(path('a.ts'));
		const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(baseN, old) });
		const blocks = sinceBlocks(changeOf(old, headN), current, map, lineCountOf(20));
		const lines = changeLines(blocks).map((l) => [
			l.kind,
			l.line.text,
			l.kind === 'context' ? undefined : l.unit
		]);
		expect(lines).toEqual([
			['deleted', 'reviewed', undefined],
			['added', 'line 2', undefined],
			['deleted', 'line 15', { side: 'old', line: 15 }],
			['added', 'now', { side: 'new', line: 15 }]
		]);
		expect(blocks.map((b) => b.kind)).toEqual(['hunk', 'hidden', 'hunk', 'hidden']);
	});

	it('draws no lines for a file without text', () => {
		const binary: FileDiff = {
			...changeOf(tree({ 'a.ts': ['x'] }), tree({ 'a.ts': ['y'] })),
			content: { kind: 'binary' }
		};
		expect(
			sinceBlocks(binary, undefined, TreeLineMap.of({ kind: 'diff', files: [] }), undefined)
		).toEqual([]);
	});

	it('ties a line only to a change of the current version on the same text', () => {
		const lines = fc.array(fc.constantFrom('x', 'y', 'z', '{', '}'), { maxLength: 10 });
		fc.assert(
			fc.property(lines, lines, lines, (base, earlier, now) => {
				fc.pre(earlier.join('\n') !== now.join('\n'));
				const baseN = tree({ 'a.ts': base });
				const old = tree({ 'a.ts': earlier });
				const headN = tree({ 'a.ts': now });
				const current = diffOf(baseN, headN).byPath.get(path('a.ts'));
				const map = TreeLineMap.of({ kind: 'diff', files: treeDiff(baseN, old) });
				const change = changeOf(old, headN);
				const shown = changeLines(sinceBlocks(change, current, map, lineCountOf(now.length)));
				const changes = change.content.kind === 'text' ? change.content.hunks : [];
				expect(shown).toHaveLength(
					changes.flatMap((h) => h.lines).filter((l) => l.kind !== 'context').length
				);
				for (const line of shown) {
					const changed = current?.changed;
					if (line.kind === 'added') {
						expect(line.unit !== undefined).toBe(changed?.new.has(line.line.new) === true);
						if (line.unit !== undefined) expect(line.unit.line).toBe(line.line.new);
					} else if (line.kind === 'deleted' && line.unit !== undefined) {
						expect(line.unit.side).toBe('old');
						expect(changed?.old.has(line.unit.line)).toBe(true);
						expect(base[line.unit.line - 1]).toBe(line.line.text);
					}
				}
			})
		);
	});
});
