/**
 * Fixture repositories for reading diffs, each tagged `base` and `head`.
 *
 * Shared by the integration tests of `readDiff` and by
 * `scripts/capture-diff-fixtures.ts`, which records git's output for these same
 * repositories as the core parser's test fixtures.
 */
import { parseCommitId, type CommitId } from '#lib/core/commit-id.tiny.ts';
import { defineFixture, type Fixture } from './git-repo.ts';

const lines = (prefix: string, count: number): string =>
	Array.from({ length: count }, (_, i) => `${prefix} line ${String(i + 1)}\n`).join('');

/**
 * A file whose function lines hold characters that JavaScript treats as line
 * terminators, or that are easy to mistake for them, but that git treats as
 * ordinary text: only `\n` ends a line in git's output. A change below each one
 * makes git use it as a hunk heading.
 */
const SEPARATOR_HEADINGS = [
	'function lineSeparator() { "\u2028" }',
	'function paragraphSeparator() { "\u2029" }',
	'function carriageReturn() { "\r" }',
	'function formFeed() { "\f" }',
	'function verticalTab() { "\v" }',
	'function nextLine() { "\u0085" }'
];

function separatorBlocks(changed: boolean): string {
	return SEPARATOR_HEADINGS.map((heading, i) => {
		const filler = Array.from({ length: 10 }, (_, n) =>
			n === 6 && changed ? `  edited ${String(i)}\u2028here\n` : `  filler ${String(n)}\n`
		);
		return `${heading}\n${filler.join('')}`;
	}).join('');
}

/** The commit a submodule entry points at. git does not check that it exists. */
const SUBMODULE_BEFORE = '1111111111111111111111111111111111111111';
const SUBMODULE_AFTER = '2222222222222222222222222222222222222222';
const SUBMODULE_ADDED = '3333333333333333333333333333333333333333';

/** One file for every awkward kind of change. */
export const awkwardChanges: Fixture = defineFixture('awkward-changes', async (repo) => {
	await repo.write('modified.txt', 'one\n\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n');
	await repo.write('deleted.txt', 'gone\nfor\ngood\n');
	await repo.write('renamed-before.txt', lines('pure rename', 10));
	await repo.write('edited-before.txt', lines('rename with edits', 10));
	await repo.write('copy-source.txt', lines('copy source', 10));
	await repo.write('mode.sh', '#!/bin/sh\necho hi\n');
	await repo.write('becomes-link.txt', 'link me\n');
	await repo.write('becomes-submodule', 'was a file\n');
	await repo.write('binary.bin', new Uint8Array([0, 1, 2, 3, 0, 255]));
	await repo.write('empty-deleted', '');
	await repo.write('no-newline.txt', 'a\nb');
	await repo.write('crlf.txt', 'one\r\ntwo\r\nthree\r\n');
	await repo.write('long-line.txt', `${'x'.repeat(20_000)}\n`);
	await repo.write('odd names/with space.txt', 'a file with a space in its name\n');
	await repo.write('separators.js', separatorBlocks(false));
	repo.setGitlink('vendor/lib', parseCommit(SUBMODULE_BEFORE));
	await repo.commit('base', 'base');

	await repo.write(
		'modified.txt',
		'one\n\nTHREE\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\n'
	);
	await repo.remove('deleted.txt');
	await repo.move('renamed-before.txt', 'renamed-after.txt');
	await repo.move('edited-before.txt', 'edited-after.txt');
	await repo.write(
		'edited-after.txt',
		lines('rename with edits', 10).replace('line 5\n', 'line five\n')
	);
	await repo.write('copy-target.txt', lines('copy source', 10));
	await repo.write('copy-source.txt', `${lines('copy source', 10)}one more\n`);
	await repo.setExecutable('mode.sh', true);
	await repo.symlink('becomes-link.txt', 'modified.txt');
	await repo.remove('becomes-submodule');
	repo.setGitlink('becomes-submodule', parseCommit(SUBMODULE_ADDED));
	await repo.write('binary.bin', new Uint8Array([0, 1, 2, 4, 0, 255]));
	await repo.remove('empty-deleted');
	await repo.write('no-newline.txt', 'a\nc');
	await repo.write('crlf.txt', 'one\r\nTWO\r\nthree\r\n');
	await repo.write('long-line.txt', `${'y'.repeat(20_000)}\n`);
	await repo.move('odd names/with space.txt', 'odd names/ünïcödé "quoted".txt');
	await repo.write('odd names/new\nline.txt', 'a newline in the name\n');
	await repo.write('odd names/tab\there.txt', 'a tab in the name\n');
	await repo.write('added.txt', 'new\nfile\n');
	await repo.write('separators.js', separatorBlocks(true));
	await repo.write(
		'assets/logo.png',
		new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
	);
	repo.setGitlink('vendor/lib', parseCommit(SUBMODULE_AFTER));
	repo.setGitlink('vendor/added', parseCommit(SUBMODULE_ADDED));
	await repo.commit('head', 'head');
});

/** A plain modification in a SHA-256 repository, for 64-character object ids. */
export const sha256Repository: Fixture = defineFixture(
	'sha256-repository',
	async (repo) => {
		await repo.write('file.txt', 'before\n');
		await repo.commit('base', 'base');
		await repo.write('file.txt', 'after\n');
		await repo.commit('head', 'head');
	},
	{ objectFormat: 'sha256' }
);

/** An empty file added, alone: next to a deleted empty file git would call it a rename. */
export const emptyFileAdded: Fixture = defineFixture('empty-file-added', async (repo) => {
	await repo.write('README', 'hello\n');
	await repo.commit('base', 'base');
	await repo.write('empty', '');
	await repo.commit('head', 'head');
});

/** A path as bytes: text parts in UTF-8, numbers as single bytes. */
export function pathBytes(...parts: readonly (string | number)[]): Uint8Array {
	return Uint8Array.from(
		parts.flatMap((p) => (typeof p === 'number' ? [p] : [...new TextEncoder().encode(p)]))
	);
}

/**
 * Paths that are not valid UTF-8: two that differ only in such a byte, one in a
 * directory whose name is not UTF-8, and a valid path that looks like an escaped
 * one. The work tree is emptied after the last commit, because copying a fixture
 * reads file names as text; the trees hold everything the tests need.
 */
export const oddPathBytes: Fixture = defineFixture('odd-path-bytes', async (repo) => {
	const paths = [
		pathBytes('caf', 0xe9, '.txt'),
		pathBytes('caf', 0xe8, '.txt'),
		pathBytes('dir', 0xff, '/inner.txt'),
		pathBytes('caf\\xE9.txt')
	];
	for (const path of paths) await repo.writeRaw(path, 'one\n');
	await repo.commit('base', 'base');
	for (const path of paths) await repo.writeRaw(path, 'one\ntwo\n');
	await repo.commit('head', 'head');
	await repo.removeRaw(pathBytes('dir', 0xff));
	for (const path of paths) await repo.removeRaw(path);
});

/**
 * A Latin-1 file whose first line changes only in a byte that is not valid
 * UTF-8, `caf` E9 to `caf` E8, beside a line with another such byte that does
 * not change. Not recorded, as `oddPathBytes` is not: recorded output is text.
 */
export const latin1Content: Fixture = defineFixture('latin1-content', async (repo) => {
	await repo.write('menu.txt', pathBytes('caf', 0xe9, '\nna', 0xef, 've\n'));
	await repo.commit('base', 'base');
	await repo.write('menu.txt', pathBytes('caf', 0xe8, '\nna', 0xef, 've\n'));
	await repo.commit('head', 'head');
});

/**
 * Paths with backslashes, uncommitted, where reading what an agent sends the
 * wrong way names another real file: `a\b.txt` is shown to an agent as
 * `"a\\\\b.txt"`, whose text between the quotes is the escaped form of
 * `a\\b.txt`, here too. `only\one.txt` has no such neighbour.
 */
export const backslashPaths: Fixture = defineFixture('backslash-paths', async (repo) => {
	await repo.write('README.md', '# Backslashes\n');
	await repo.commit('base', 'base');
	await repo.write('a\\b.txt', 'one backslash\n');
	await repo.write('a\\\\b.txt', 'two backslashes\n');
	await repo.write('only\\one.txt', 'alone\n');
});

/**
 * `a\\b.txt` committed and left as it is, beside `a\b.txt`, added: what is
 * between the quotes of `a\b.txt`'s form is the escaped form of the file the
 * diff does not change. So too, unchanged, a file `x\\y` beside a folder `x\y`.
 */
export const backslashBesideUnchanged: Fixture = defineFixture(
	'backslash-beside-unchanged',
	async (repo) => {
		await repo.write('a\\\\b.txt', 'two backslashes, unchanged\n');
		await repo.write('x\\\\y', 'a file\n');
		await repo.write('x\\y/inner.txt', 'in a folder\n');
		await repo.commit('base', 'base');
		await repo.write('a\\b.txt', 'one backslash\n');
	}
);

/**
 * Every fixture that `scripts/capture-diff-fixtures.ts` records. `oddPathBytes`
 * and `latin1Content` are not among them: core tests load recorded output as text, which cannot hold its
 * bytes, so it is read from the real repository instead.
 */
export const diffFixtures: readonly Fixture[] = [awkwardChanges, emptyFileAdded, sha256Repository];

function parseCommit(value: string): CommitId {
	const parsed = parseCommitId(value);
	if (!parsed.ok) throw new Error(`Not a commit id: ${value}`);
	return parsed.value;
}
