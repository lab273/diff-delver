import { randomIds } from '#lib/server/system.ts';
import { mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { FileDiff } from '#lib/core/diff/file-diff.ts';
import { parseBlobId } from '#lib/core/blob-id.tiny.ts';
import { parseByteSize } from '#lib/core/byte-size.tiny.ts';
import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { ObjectFormat } from '#lib/core/object-format.ts';
import { escapedRepoPath, repoPathFromBytes } from '#lib/core/path-bytes.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRepositoryName, type RepositoryName } from '#lib/core/repository-name.tiny.ts';
import { ok } from '#lib/core/result.ts';
import { parseSnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import { parseStoreId, type StoreId } from '#lib/core/store-id.tiny.ts';
import { parseTreeId, type TreeId } from '#lib/core/tree-id.tiny.ts';
import {
	awkwardChanges,
	unicodePaths,
	sha256Repository
} from '../../../../tests/support/diff-fixtures.ts';
import { listDirectory, listingsAround } from '../../../../tests/support/directory-listing.ts';
import { emptyRepo, tempDirectory, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../tests/support/git-repo.ts';
import { readDiff } from '../git/read-diff.ts';
import { gitProcessesStarted, runGit, runGitText } from '../git/run-git.ts';
import {
	collectGarbage,
	deleteSnapshot,
	describeLinesError,
	describeSnapshotDiffError,
	describeStoreError,
	ensureStore,
	FETCHING_REFS,
	generatedPaths,
	listSnapshotPaths,
	listSnapshots,
	listStores,
	mergeTrees,
	readBlobStart,
	readBlobWithin,
	readTreeDiff,
	readTreeDiffAround,
	openSnapshot,
	openSnapshotRef,
	openStore,
	readSnapshotDiff,
	readSnapshotFile,
	readSnapshotFileStart,
	readSnapshotFileWithin,
	readSnapshotLines,
	removeStaleFolders,
	snapshotLineCountWithin,
	snapshotLinesReach,
	snapshotRefOf,
	storeDirectory,
	takeSnapshot,
	type LinesError,
	type Snapshot,
	type Store,
	type StoreError,
	type TakenSnapshot
} from './index.ts';

function storeId(text = 'test-store'): StoreId {
	const id = parseStoreId(text);
	if (!id.ok) throw new Error(`bad store id ${text}`);
	return id.value;
}

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(`bad path ${text}`);
	return parsed.value;
}

function repositoryName(text: string): RepositoryName {
	const parsed = parseRepositoryName(text);
	if (!parsed.ok) throw new Error('bad repository name');
	return parsed.value;
}

function line(n: number): LineNumber {
	const parsed = parseLineNumber(n);
	if (!parsed.ok) throw new Error('bad line');
	return parsed.value;
}

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
	if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
	return result.value;
}

async function objectsOf(repo: GitRepo): Promise<AbsolutePath> {
	return absolutePath(
		(await repo.git('rev-parse', '--path-format=absolute', '--git-path', 'objects')).trim()
	);
}

async function store(format: ObjectFormat = 'sha1', id = storeId()): Promise<Store> {
	return value(
		await ensureStore(await tempDirectory(), id, format, repositoryName('/somewhere/repo'))
	);
}

/** A snapshot of two trees of a repository, copied from its object directory. */
async function snapshotOf(
	target: Store,
	repo: GitRepo,
	base: TreeId,
	head: TreeId
): Promise<TakenSnapshot> {
	const copyFrom = await objectsOf(repo);
	return value(
		await takeSnapshot(target, randomIds.snapshotId(), () =>
			Promise.resolve(ok({ base, head, copyFrom }))
		)
	);
}

/** Makes every object file of the store look `hours` old, as if written that long ago. */
async function ageObjects(target: Store, hours: number): Promise<void> {
	const then = new Date(Date.now() - hours * 3_600_000);
	const objects = join(target.dir, 'objects');
	for (const entry of await readdir(objects, { recursive: true, withFileTypes: true })) {
		if (entry.isFile()) await utimes(join(entry.parentPath, entry.name), then, then);
	}
}

/** Writes a blob into the store that no snapshot refers to. */
async function unpinnedBlob(target: Store, content: string): Promise<string> {
	return value(
		await runGitText({ cwd: target.dir, args: ['hash-object', '-w', '--stdin'], input: content })
	);
}

/** What `read` gives, and how many git processes it started. */
async function counted<T>(read: () => Promise<T>): Promise<{ result: T; git: number }> {
	const before = gitProcessesStarted();
	const result = await read();
	return { result, git: gitProcessesStarted() - before };
}

function bytes(n: number) {
	return value(parseByteSize(n));
}

async function hasObject(target: Store, id: string): Promise<boolean> {
	return (await runGit({ cwd: target.dir, args: ['cat-file', '-e', id] })).ok;
}

describe('the snapshot store', () => {
	it('holds both trees whole, so the diff and every file read the same after the repository is gone', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const expected = value(await readDiff(repo.dir, base.tree, head.tree));
		const target = await store();
		const { snapshot, copied } = await snapshotOf(target, repo, base.tree, head.tree);
		expect(copied).toBeGreaterThan(20);
		await rm(repo.dir, { recursive: true, force: true });

		expect(value(await readSnapshotDiff(snapshot))).toEqual(expected);
		const file = value(await readSnapshotFile(snapshot, 'new', path('modified.txt')));
		expect(Buffer.from(file.bytes).toString('utf8')).toBe(
			'one\n\nTHREE\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\n'
		);
		expect(file).toMatchObject({ mode: '100644', kind: 'regular', size: 53, binary: false });
		const old = value(await readSnapshotFile(snapshot, 'old', path('deleted.txt')));
		expect(Buffer.from(old.bytes).toString('utf8')).toBe('gone\nfor\ngood\n');
		// Only the start of a file, when that is all that is wanted, with its whole size.
		const start = value(await readSnapshotFileStart(snapshot, 'new', path('modified.txt'), 4));
		expect(Buffer.from(start.start).toString('utf8')).toBe('one\n');
		expect(start).toMatchObject({ kind: 'regular', size: 53 });
		const whole = value(await readSnapshotFileStart(snapshot, 'old', path('deleted.txt'), 100));
		expect(Buffer.from(whole.start).toString('utf8')).toBe('gone\nfor\ngood\n');
		// The snapshot is complete without the repository: git finds nothing missing.
		const check = await runGit({
			cwd: target.dir,
			args: ['rev-list', '--objects', '--missing=print', snapshot.base, snapshot.head]
		});
		expect(value(check).stdout.toString('utf8')).not.toMatch(/^\?/m);
	});

	it('never writes to the repository it copies from', async () => {
		const repo = await useFixture(awkwardChanges);
		await repo.git('gc', '--quiet');
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const target = await store();
		const { before, after } = await listingsAround([repo.dir], () =>
			snapshotOf(target, repo, base.tree, head.tree)
		);
		expect(after).toEqual(before);
	});

	it('copies only what it does not have, so snapshots of one repository share what did not change', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const target = await store();
		const first = await snapshotOf(target, repo, base.tree, head.tree);
		const again = await snapshotOf(target, repo, base.tree, head.tree);
		expect(again.copied).toBe(0);
		expect(again.snapshot.id).not.toBe(first.snapshot.id);
		await repo.write('modified.txt', 'changed again\n');
		const next = await repo.commit('next');
		const third = await snapshotOf(target, repo, head.tree, next.tree);
		// The new blob and the new root tree; every other object was there already.
		expect(third.copied).toBe(2);
	});

	it('tells whether a file reaches a line, reading only as far as it', async () => {
		const repo = await emptyRepo();
		const count = 32_000;
		const large = Array.from({ length: count }, (_, i) => `line ${String(i + 1)}\n`).join('');
		// Lines before a NUL byte within git's binary probe: binary, however few lines are asked for.
		const nul = `${'text\n'.repeat(1000)}\0`;
		await repo.write('large.txt', large);
		await repo.write('late-nul.txt', nul);
		await repo.write('crlf.txt', 'one\r\ntwo\r\n');
		await repo.write('no-newline.txt', 'a\nb');
		await repo.write('empty.txt', '');
		const tree = (await repo.commit('files')).tree;
		const { snapshot } = await snapshotOf(await store(), repo, tree, tree);
		const reach = async (name: string, last: number) =>
			value(await snapshotLinesReach(snapshot, 'new', path(name), line(last)));

		// A line near the start is told from the start alone.
		const early = await reach('large.txt', 3);
		expect(early.lineCount).toBeUndefined();
		expect(early.read).toBeLessThan(large.length / 4);
		expect((await reach('large.txt', count)).lineCount).toBeUndefined();
		expect(await reach('large.txt', count + 1)).toEqual({ lineCount: count, read: large.length });

		// Counted as linesOf counts them: a last line with no newline is a line, an empty file has none.
		expect((await reach('crlf.txt', 2)).lineCount).toBeUndefined();
		expect((await reach('crlf.txt', 3)).lineCount).toBe(2);
		expect((await reach('no-newline.txt', 2)).lineCount).toBeUndefined();
		expect((await reach('no-newline.txt', 3)).lineCount).toBe(2);
		expect((await reach('empty.txt', 1)).lineCount).toBe(0);

		const refused = await snapshotLinesReach(snapshot, 'new', path('late-nul.txt'), line(1));
		expect(refused.ok ? 'ok' : refused.error.kind).toBe('FileIsBinary');
	});

	it('reads a file, its start, its line count or a blob with one git each, only as far as wanted', async () => {
		const repo = await emptyRepo();
		const count = 1_000;
		const large = Array.from({ length: count }, (_, i) => `line ${String(i + 1)}\n`).join('');
		await repo.write('large.txt', large);
		await repo.write('crlf.txt', 'one\r\ntwo\r\n');
		await repo.write('no-newline.txt', 'a\nb');
		await repo.write('empty.txt', '');
		await repo.write('late-nul.txt', `${'text\n'.repeat(1000)}\0`);
		await repo.write('folder/inside.txt', 'in\n');
		const tree = (await repo.commit('files')).tree;
		const { snapshot } = await snapshotOf(await store(), repo, tree, tree);
		const size = bytes(large.length);

		const whole = await counted(() => readSnapshotFile(snapshot, 'new', path('large.txt')));
		expect(whole.git).toBe(1);
		expect(Buffer.from(value(whole.result).bytes).toString('utf8')).toBe(large);
		const start = await counted(() => readSnapshotFileStart(snapshot, 'new', path('large.txt'), 7));
		expect(start.git).toBe(1);
		expect(value(start.result)).toMatchObject({
			size,
			start: new TextEncoder().encode('line 1\n')
		});
		const refused = await counted(() =>
			readSnapshotFileWithin(snapshot, 'new', path('large.txt'), bytes(large.length - 1))
		);
		expect(refused.git).toBe(1);
		expect(refused.result.ok ? 'read' : refused.result.error).toMatchObject({
			kind: 'FileTooLarge',
			size
		});

		// Counted as linesOf counts them, none of the file kept.
		const lineCount = async (name: string, most = size) =>
			counted(() => snapshotLineCountWithin(snapshot, 'new', path(name), most));
		expect(await lineCount('large.txt')).toEqual({ result: ok(count), git: 1 });
		expect(value((await lineCount('crlf.txt')).result)).toBe(2);
		expect(value((await lineCount('no-newline.txt')).result)).toBe(2);
		expect(value((await lineCount('empty.txt')).result)).toBe(0);
		const notCounted = await Promise.all(
			[
				lineCount('large.txt', bytes(10)),
				lineCount('late-nul.txt'),
				lineCount('folder'),
				lineCount('nowhere.txt')
			].map(async (r) => {
				const { result } = await r;
				return result.ok ? 'counted' : result.error.kind;
			})
		);
		expect(notCounted).toEqual(['FileTooLarge', 'FileIsBinary', 'PathIsDirectory', 'PathNotFound']);

		const blob = value(whole.result).blob;
		const within = await counted(() => readBlobWithin(snapshot, blob, size));
		expect(within.git).toBe(1);
		expect(value(within.result)).toMatchObject({ kind: 'read', size });
		expect(value(await readBlobWithin(snapshot, blob, bytes(10)))).toEqual({ kind: 'large', size });
		const blobStart = await counted(() => readBlobStart(snapshot, blob, 4));
		expect(blobStart.git).toBe(1);
		expect(value(blobStart.result)).toEqual({
			kind: 'read',
			start: new TextEncoder().encode('line'),
			size
		});
		const absent = value(parseBlobId('0123456789abcdef0123456789abcdef01234567'));
		expect(value(await readBlobWithin(snapshot, absent, size))).toEqual({ kind: 'missing' });
		expect(value(await readBlobStart(snapshot, absent, 4))).toEqual({ kind: 'missing' });
	});

	it('opens an unchanged store and a snapshot again without git, and forgets one deleted, collected or made again', async () => {
		const repo = await useFixture(awkwardChanges);
		const target = await store();
		const dataDirectory = absolutePath(join(target.dir, '..', '..'));
		const { snapshot } = await snapshotOf(
			target,
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		const ref = snapshotRefOf(snapshot);
		const first = await counted(() => openSnapshotRef(dataDirectory, ref));
		expect(value(first.result)).toEqual(snapshot);
		const again = await counted(() => openSnapshotRef(dataDirectory, ref));
		expect(again.git).toBe(0);
		expect(value(again.result).store).toBe(value(first.result).store);

		value(await deleteSnapshot(value(again.result).store, snapshot.id));
		const deleted = await openSnapshotRef(dataDirectory, ref);
		expect(deleted.ok ? 'opened' : deleted.error.kind).toBe('SnapshotNotFound');

		// One whose ref is deleted by hand is looked up again once the store is collected.
		const byHand = (await snapshotOf(target, repo, snapshot.base, snapshot.head)).snapshot;
		value(await openSnapshot(target, byHand.id));
		await runGitText({
			cwd: target.dir,
			args: ['update-ref', '-d', `refs/diff-delver/snapshots/${byHand.id}`]
		});
		value(await openSnapshot(target, byHand.id));
		value(await collectGarbage(target));
		const collected = await openSnapshot(target, byHand.id);
		expect(collected.ok ? 'opened' : collected.error.kind).toBe('SnapshotNotFound');

		// Collected through another `Store` of the same folder, as one held from before
		// `openStore` read it again, it is forgotten for every holder.
		const heldElsewhere = (await snapshotOf(target, repo, snapshot.base, snapshot.head)).snapshot;
		value(await openSnapshot(target, heldElsewhere.id));
		await runGitText({
			cwd: target.dir,
			args: ['update-ref', '-d', `refs/diff-delver/snapshots/${heldElsewhere.id}`]
		});
		value(await collectGarbage({ ...target }));
		const forgotten = await openSnapshot(target, heldElsewhere.id);
		expect(forgotten.ok ? 'opened' : forgotten.error.kind).toBe('SnapshotNotFound');

		// A store made again in its place is read again, with none of the old one's snapshots.
		const kept = (await snapshotOf(target, repo, snapshot.base, snapshot.head)).snapshot;
		value(await openSnapshot(target, kept.id));
		await rm(target.dir, { recursive: true });
		const remade = value(
			await ensureStore(dataDirectory, target.id, 'sha1', repositoryName('/elsewhere/repo'))
		);
		expect(remade).not.toBe(target);
		expect(remade.repository).toBe('/elsewhere/repo');
		const gone = await openSnapshot(remade, kept.id);
		expect(gone.ok ? 'opened' : gone.error.kind).toBe('SnapshotNotFound');
	});

	it('reads binary files, symbolic links and lines, and says plainly what is not a file', async () => {
		const repo = await useFixture(awkwardChanges);
		const { snapshot } = await snapshotOf(
			await store(),
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		const binary = value(await readSnapshotFile(snapshot, 'new', path('binary.bin')));
		expect(binary).toMatchObject({ binary: true, size: 6 });
		expect([...binary.bytes]).toEqual([0, 1, 2, 4, 0, 255]);
		const link = value(await readSnapshotFile(snapshot, 'new', path('becomes-link.txt')));
		expect(link).toMatchObject({ mode: '120000', kind: 'symlink', binary: false });
		expect(Buffer.from(link.bytes).toString('utf8')).toBe('modified.txt');
		const executable = value(await readSnapshotFile(snapshot, 'new', path('mode.sh')));
		expect(executable.kind).toBe('executable');

		const lines = value(
			await readSnapshotLines(snapshot, 'new', path('crlf.txt'), line(2), line(9))
		);
		expect(lines).toEqual({
			lines: [
				{ number: 2, text: 'TWO\r' },
				{ number: 3, text: 'three\r' }
			],
			lineCount: 3
		});
		const lastLine = value(
			await readSnapshotLines(snapshot, 'new', path('no-newline.txt'), line(2), line(2))
		);
		expect(lastLine.lines).toEqual([{ number: 2, text: 'c' }]);

		const errors = await Promise.all([
			readSnapshotLines(snapshot, 'new', path('binary.bin'), line(1), line(1)),
			readSnapshotLines(snapshot, 'new', path('odd names'), line(1), line(1)),
			readSnapshotLines(snapshot, 'new', path('vendor/lib'), line(1), line(1)),
			readSnapshotLines(snapshot, 'new', path('deleted.txt'), line(1), line(1)),
			readSnapshotLines(snapshot, 'old', path('added.txt/below'), line(1), line(1))
		]);
		const kinds = errors.map((r) => (r.ok ? 'ok' : r.error.kind));
		expect(kinds).toEqual([
			'FileIsBinary',
			'PathIsDirectory',
			'PathIsSubmodule',
			'PathNotFound',
			'PathNotFound'
		]);
		for (const result of errors) {
			if (!result.ok) expect(describeLinesError(result.error)).toMatch(/\.$/);
		}
	});

	it('lists the paths of either tree, with submodules and links, for a file opener', async () => {
		const repo = await useFixture(awkwardChanges);
		const { snapshot } = await snapshotOf(
			await store(),
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		const listed = value(await listSnapshotPaths(snapshot, 'new'));
		const kinds = new Map(listed.map((entry) => [entry.path, entry.kind]));
		expect(kinds.get(path('vendor/lib'))).toBe('submodule');
		expect(kinds.get(path('becomes-link.txt'))).toBe('symlink');
		expect(kinds.get(path('odd names/new\nline.txt'))).toBe('regular');
		expect(kinds.has(path('deleted.txt'))).toBe(false);
		expect(
			value(await listSnapshotPaths(snapshot, 'old')).some((e) => e.path === 'deleted.txt')
		).toBe(true);
	});

	it('reads Unicode paths and literal backslashes exactly', async () => {
		const repo = await useFixture(unicodePaths);
		const { snapshot } = await snapshotOf(
			await store(),
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		const listed = value(await listSnapshotPaths(snapshot, 'new'));
		expect(listed.map((entry) => escapedRepoPath(entry.path))).toEqual([
			'caf\\\\xE9.txt',
			'caf犬.txt',
			'caf猫.txt',
			'dir猫/inner.txt'
		]);
		const odd = value(repoPathFromBytes(Buffer.from('dir猫/inner.txt')));
		const file = value(await readSnapshotFile(snapshot, 'new', odd));
		expect(Buffer.from(file.bytes).toString('utf8')).toBe('one\ntwo\n');
		const generated = value(
			await generatedPaths(
				snapshot,
				listed.map((entry) => entry.path)
			)
		);
		expect(generated.size).toBe(0);
	});

	it("finds the files the head tree's attributes mark generated, and nothing from elsewhere", async () => {
		const repo = await emptyRepo();
		await repo.write('src/app.ts', 'one\n');
		const base = await repo.commit('base');
		await repo.write(
			'.gitattributes',
			'gen/** linguist-generated\n*.min.js linguist-generated=true\nkeep.min.js -linguist-generated\nno.js linguist-generated=false\n'
		);
		for (const name of ['gen/a.ts', 'x.min.js', 'keep.min.js', 'no.js', 'src/app.ts']) {
			await repo.write(name, 'two\n');
		}
		await repo.write('src/.gitattributes', 'app.ts linguist-generated\n');
		const head = await repo.commit('head');
		// Attributes outside the head tree are not the snapshot's.
		await repo.write('.git/info/attributes', 'no.js linguist-generated\n');
		await repo.write('.gitattributes', '* linguist-generated\n');
		const { snapshot } = await snapshotOf(await store(), repo, base.tree, head.tree);
		const changed = value(await readSnapshotDiff(snapshot)).map((file) => file.path);
		const generated = value(await generatedPaths(snapshot, changed));
		expect([...generated].toSorted()).toEqual(['gen/a.ts', 'src/app.ts', 'x.min.js']);
	});

	it('keeps a SHA-256 repository in a SHA-256 store', async () => {
		const repo = await useFixture(sha256Repository);
		const target = await store('sha256', storeId('sha256-store'));
		expect(target.objectFormat).toBe('sha256');
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const { snapshot } = await snapshotOf(target, repo, base.tree, head.tree);
		const [file] = value(await readSnapshotDiff(snapshot));
		expect(file?.new?.blob).toHaveLength(64);
		expect(
			value(await openStore(absolutePath(join(target.dir, '..', '..')), target.id)).objectFormat
		).toBe('sha256');
	});

	it('copies from a repository whose path holds quotes, backslashes, colons and a newline', async () => {
		const outer = await emptyRepo();
		const repo = await GitRepo.init(absolutePath(join(outer.dir, 'odd "dir"\\:\nname')));
		await repo.write('t.txt', 'one\n');
		const base = await repo.commit('base');
		await repo.write('t.txt', 'two\n');
		const head = await repo.commit('head');
		const { snapshot } = await snapshotOf(await store(), repo, base.tree, head.tree);
		expect(value(await readSnapshotDiff(snapshot)).map((f) => f.path)).toEqual(['t.txt']);
	});

	it('opens, lists and deletes snapshots by id, and collecting garbage frees only what nothing uses', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const target = await store();
		const kept = (await snapshotOf(target, repo, base.tree, head.tree)).snapshot;
		await repo.write('only-in-dropped.txt', 'nothing else has this\n');
		const extra = await repo.commit('extra');
		const dropped = (await snapshotOf(target, repo, head.tree, extra.tree)).snapshot;
		const dataDirectory = absolutePath(join(target.dir, '..', '..'));

		expect(value(await openSnapshotRef(dataDirectory, snapshotRefOf(kept)))).toEqual(kept);
		const listed = value(await listSnapshots(target)).map((s) => s.id);
		expect(listed.toSorted()).toEqual([kept.id, dropped.id].toSorted());

		value(await deleteSnapshot(target, dropped.id));
		const again = await deleteSnapshot(target, dropped.id);
		expect(again.ok ? 'deleted twice' : again.error.kind).toBe('SnapshotNotFound');
		const opened = await openSnapshot(target, dropped.id);
		expect(opened.ok ? 'opened' : opened.error.kind).toBe('SnapshotNotFound');
		expect(value(await listSnapshots(target)).map((s) => s.id)).toEqual([kept.id]);

		expect(await hasObject(target, dropped.head)).toBe(true);
		await ageObjects(target, 2);
		value(await collectGarbage(target));
		expect(await hasObject(target, dropped.head)).toBe(false);
		expect(await hasObject(target, kept.head)).toBe(true);
		expect(value(await readSnapshotDiff(kept))).toEqual(
			value(await readDiff(repo.dir, base.tree, head.tree))
		);
	});

	it('keeps objects no snapshot pins yet for an hour, so another process taking one keeps them', async () => {
		const target = await store();
		const old = await unpinnedBlob(target, 'written two hours ago, never pinned\n');
		await ageObjects(target, 2);
		const fresh = await unpinnedBlob(target, 'written just now, not pinned yet\n');
		value(await collectGarbage(target));
		expect(await hasObject(target, fresh)).toBe(true);
		expect(await hasObject(target, old)).toBe(false);
	});

	it('deletes the refs a fetch stopped midway left behind before it collects, which git could not walk', async () => {
		const target = await store();
		// A commit whose parent was only borrowed, from a clone the store never had.
		const tree = value(await runGitText({ cwd: target.dir, args: ['mktree'], input: '' }));
		const missing = '1'.repeat(40);
		const orphan = value(
			await runGitText({
				cwd: target.dir,
				args: ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'],
				input: `tree ${tree}\nparent ${missing}\nauthor A <a@example.com> 1 +0000\ncommitter A <a@example.com> 1 +0000\n\nfetched\n`
			})
		);
		value(
			await runGit({
				cwd: target.dir,
				args: ['update-ref', `${FETCHING_REFS}stopped/known/0`, orphan]
			})
		);
		// And one at an object a fetch wrote into its own folder, which went with it.
		const head = join(target.dir, FETCHING_REFS, 'stopped', 'head');
		await writeFile(head, `${'2'.repeat(40)}\n`);
		const plain = await runGit({ cwd: target.dir, args: ['gc', '--quiet'] });
		expect(plain.ok).toBe(false);

		value(await collectGarbage(target));
		expect(
			value(
				await runGitText({
					cwd: target.dir,
					args: ['for-each-ref', '--format=%(refname)', FETCHING_REFS]
				})
			)
		).toBe('');
	});

	it('removes folders a crash left behind once they are an hour old, and nothing else', async () => {
		const dataDirectory = await tempDirectory();
		const stores = join(dataDirectory, 'stores');
		const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
		for (const name of ['.new-old', '.new-fresh', 'kept-old.git']) {
			await mkdir(join(stores, name, 'objects'), { recursive: true });
		}
		await utimes(join(stores, '.new-old'), twoHoursAgo, twoHoursAgo);
		await utimes(join(stores, 'kept-old.git'), twoHoursAgo, twoHoursAgo);
		value(await ensureStore(dataDirectory, storeId(), 'sha1', repositoryName('/repo')));
		expect((await readdir(stores)).toSorted()).toEqual(
			['.new-fresh', 'kept-old.git', `${storeId()}.git`].toSorted()
		);

		const temporary = await tempDirectory();
		for (const name of ['diff-delver-index-old', 'diff-delver-index-fresh', 'other-old']) {
			await mkdir(join(temporary, name, 'repo'), { recursive: true });
		}
		await utimes(join(temporary, 'diff-delver-index-old'), twoHoursAgo, twoHoursAgo);
		await utimes(join(temporary, 'other-old'), twoHoursAgo, twoHoursAgo);
		await removeStaleFolders(temporary, 'diff-delver-index-');
		expect((await readdir(temporary)).toSorted()).toEqual(['diff-delver-index-fresh', 'other-old']);
	});

	it('is created once even when many snapshots make it at the same time, and is listed', async () => {
		const dataDirectory = await tempDirectory();
		const made = await Promise.all(
			Array.from({ length: 6 }, () =>
				ensureStore(dataDirectory, storeId(), 'sha1', repositoryName('/repo/path'))
			)
		);
		const dirs = new Set(made.map((result) => value(result).dir));
		expect(dirs.size).toBe(1);
		const listed = value(await listStores(dataDirectory));
		expect(listed.map((s) => [s.id, s.repository, s.objectFormat])).toEqual([
			['test-store', '/repo/path', 'sha1']
		]);
		// Nothing is left behind from the stores that lost the race.
		const entries = await listDirectory(join(dataDirectory, 'stores'));
		expect(entries.filter((e) => e.includes('.new-'))).toEqual([]);
	});

	it('takes, reads, deletes and collects at the same time without losing a snapshot', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const target = await store();
		const doomed = (await snapshotOf(target, repo, base.tree, head.tree)).snapshot;
		const trees: TreeId[] = [];
		for (let i = 0; i < 4; i += 1) {
			await repo.write(`parallel-${String(i)}.txt`, `file ${String(i)}\n`);
			trees.push((await repo.commit(`parallel ${String(i)}`)).tree);
		}
		const expected = value(await readDiff(repo.dir, base.tree, head.tree));
		const [taken, read, deleted, collected] = await Promise.all([
			Promise.all(trees.map((tree) => snapshotOf(target, repo, base.tree, tree))),
			readSnapshotDiff(doomed),
			deleteSnapshot(target, doomed.id),
			collectGarbage(target)
		]);
		expect(value(read)).toEqual(expected);
		expect(deleted.ok && collected.ok).toBe(true);
		value(await collectGarbage(target));
		const remaining = value(await listSnapshots(target));
		expect(remaining).toHaveLength(4);
		for (const snapshot of taken.map((t) => t.snapshot)) {
			const diff = value(await readSnapshotDiff(snapshot));
			expect(diff.length).toBeGreaterThan(20);
		}
	});

	it('says plainly when the data directory cannot be written, and when a store or snapshot is gone', async () => {
		const blocker = join(await tempDirectory(), 'a-file');
		await writeFile(blocker, 'not a directory');
		const unusable = await ensureStore(
			absolutePath(blocker),
			storeId(),
			'sha1',
			repositoryName('/repo')
		);
		expect(unusable.ok ? 'made' : unusable.error.kind).toBe('DataDirectoryUnusable');
		// Something that is not a store where the store goes: the store cannot be put in place.
		const blocked = await tempDirectory();
		const blockedId = storeId();
		await mkdir(join(blocked, 'stores'));
		await writeFile(storeDirectory(blocked, blockedId), 'not a store');
		const notPlaced = await ensureStore(blocked, blockedId, 'sha1', repositoryName('/repo'));
		expect(notPlaced.ok ? 'made' : notPlaced.error).toMatchObject({
			kind: 'DataDirectoryUnusable',
			directory: storeDirectory(blocked, blockedId)
		});
		const dataDirectory = await tempDirectory();
		const id = value(parseSnapshotId('0'.repeat(32)));
		const missingStore = await openSnapshotRef(dataDirectory, {
			store: storeId('gone'),
			snapshot: id
		});
		expect(missingStore.ok ? 'found' : missingStore.error.kind).toBe('StoreNotFound');
		const target = value(
			await ensureStore(dataDirectory, storeId(), 'sha1', repositoryName('/repo'))
		);
		const missingSnapshot = await openSnapshot(target, id);
		expect(missingSnapshot.ok ? 'found' : missingSnapshot.error.kind).toBe('SnapshotNotFound');
		await mkdir(join(dataDirectory, 'stores', 'NOT-A-STORE.git'));
		expect(value(await listStores(dataDirectory))).toHaveLength(1);

		const errors: readonly StoreError[] = [
			unusable.ok ? { kind: 'GitNotFound' } : unusable.error,
			{ kind: 'StoreNotFound', store: storeId() },
			{ kind: 'SnapshotNotFound', store: storeId(), snapshot: id },
			{ kind: 'StoreDamaged', store: storeId(), detail: 'odd output' }
		];
		for (const error of errors) {
			expect(describeStoreError(error)).toMatch(/\. [A-Z].*\.$/);
			expect(describeSnapshotDiffError(error)).toBe(describeStoreError(error));
			const asLines: LinesError = error;
			expect(describeLinesError(asLines)).toBe(describeStoreError(error));
		}
	});

	it('reads a snapshot it can no longer find as SnapshotNotFound, not as a git failure', async () => {
		const repo = await useFixture(awkwardChanges);
		const target = await store();
		const taken = await snapshotOf(
			target,
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		await runGitText({
			cwd: target.dir,
			args: ['update-ref', '-d', `refs/diff-delver/snapshots/${taken.snapshot.id}`]
		});
		const opened = await openSnapshot(target, taken.snapshot.id);
		expect(opened.ok ? 'opened' : opened.error.kind).toBe('SnapshotNotFound');
		const stale: Snapshot = taken.snapshot;
		// A snapshot already open still reads until its objects are collected.
		expect(value(await readSnapshotDiff(stale)).length).toBeGreaterThan(0);
	});

	it('limits a diff of two trees to some paths, including Unicode paths', async () => {
		const repo = await useFixture(unicodePaths);
		const target = await store();
		const { snapshot } = await snapshotOf(
			target,
			repo,
			(await repo.snapshot('base')).tree,
			(await repo.snapshot('head')).tree
		);
		const cat = value(repoPathFromBytes(Buffer.from('caf猫.txt')));
		const odd = value(repoPathFromBytes(Buffer.from('dir猫/inner.txt')));
		const limited = value(
			await readTreeDiff(target, snapshot.base, snapshot.head, new Set([cat, odd]))
		);
		// Only the requested names are included.
		expect(limited.map((f) => escapedRepoPath(f.path))).toEqual(['caf猫.txt', 'dir猫/inner.txt']);
		expect(value(await readTreeDiff(target, snapshot.base, snapshot.head, new Set()))).toEqual([]);
		expect(value(await readTreeDiff(target, snapshot.base, snapshot.head))).toHaveLength(4);
	});

	it('limits a diff of two trees to some paths, each file paired as the whole diff pairs it', async () => {
		const repo = await emptyRepo();
		const numbered = (name: string) =>
			Array.from({ length: 20 }, (_, i) => `${name} ${String(i + 1)}\n`).join('');
		await repo.write('a.txt', numbered('a'));
		await repo.write('b.txt', numbered('b'));
		const base = await repo.commit('first');
		await repo.move('a.txt', 'moved/a.txt');
		await repo.write('moved/a.txt', numbered('a').replace('a 3\n', 'a three\n'));
		await repo.write('b.txt', numbered('b').replace('b 3\n', 'b three\n'));
		await repo.write('elsewhere.txt', numbered('elsewhere'));
		const head = await repo.commit('second');
		const target = await store();
		await snapshotOf(target, repo, base.tree, head.tree);
		const a = path('a.txt');
		const pairs = (files: readonly FileDiff[]) =>
			files.map((f) => [f.status, f.old?.path ?? null, f.new?.path ?? null]);
		// A pathspec alone sees a.txt deleted, its new path being outside it.
		expect(pairs(value(await readTreeDiff(target, base.tree, head.tree, new Set([a]))))).toEqual([
			['deleted', 'a.txt', null]
		]);
		const around = value(await readTreeDiffAround(target, base.tree, head.tree, new Set([a])));
		expect(pairs(around)).toEqual([['renamed', 'a.txt', 'moved/a.txt']]);
		const whole = value(await readTreeDiff(target, base.tree, head.tree));
		expect(around).toEqual(whole.filter((f) => f.old?.path === a));
		expect(value(await readTreeDiffAround(target, base.tree, head.tree, new Set()))).toEqual([]);
	});

	it('reads files of a diff as the whole diff has them, however git would pair them alone', async () => {
		const repo = await emptyRepo();
		const numbered = (name: string, lines = 20) =>
			Array.from({ length: lines }, (_, i) => `${name} line ${String(i + 1)}\n`).join('');
		await repo.write('copied/source.txt', numbered('source'));
		await repo.write('gone/source.txt', numbered('gone'));
		await repo.write('swap/x.txt', numbered('x'));
		await repo.write('swap/y.txt', numbered('y'));
		await repo.write('outside/a.txt', numbered('outside'));
		await repo.write('same/kept.txt', numbered('kept'));
		await repo.write('kind/link', numbered('kind'));
		await repo.write('mode/run.sh', numbered('run'));
		await repo.write('mine/a.txt', numbered('mine'));
		const base = await repo.commit('first');
		// A copy of a file also changed, and a deleted file copied twice.
		await repo.write('copied/source.txt', numbered('source').replace('line 3\n', 'line three\n'));
		await repo.write('copied/copy.txt', numbered('source').replace('line 9\n', 'line nine\n'));
		await repo.remove('gone/source.txt');
		await repo.write('gone/one.txt', numbered('gone').replace('line 4\n', 'line four\n'));
		await repo.write('gone/two.txt', numbered('gone').replace('line 5\n', 'line five\n'));
		// Two files swapped, a rename to a path outside the list, an exact one, a kind and a mode.
		await repo.write('swap/x.txt', numbered('y'));
		await repo.write('swap/y.txt', numbered('x'));
		await repo.move('outside/a.txt', 'elsewhere/a.txt');
		await repo.write('elsewhere/a.txt', numbered('outside').replace('line 2\n', 'line two\n'));
		await repo.move('same/kept.txt', 'same/moved.txt');
		await repo.remove('kind/link');
		await repo.symlink('kind/link', 'somewhere');
		await repo.setExecutable('mode/run.sh', true);
		await repo.move('mine/a.txt', 'mine/b.txt');
		await repo.write('mine/b.txt', numbered('mine').replace('line 6\n', 'line six\n'));
		const changed = await repo.commit('second');
		// Cross git's -l1000 rename limit with two blobs. Build tree entries
		// directly instead of creating and deleting thousands of working files.
		const padded = async (tree: TreeId, folder: string) => {
			const write = async (args: string[], input: string) =>
				value(await runGitText({ cwd: repo.dir, args, input }));
			const blob = await write(['hash-object', '-w', '--stdin'], numbered(folder, 12));
			const entries = Array.from(
				{ length: 1001 },
				(_, i) => `100644 blob ${blob}\t${String(i)}.txt\n`
			);
			const subtree = await write(['mktree'], entries.join(''));
			const files = await repo.git('ls-tree', tree);
			return value(
				parseTreeId(await write(['mktree'], `${files}040000 tree ${subtree}\t${folder}\n`))
			);
		};
		const old = await padded(base.tree, 'old');
		const head = await padded(changed.tree, 'new');
		const target = await store();
		await snapshotOf(target, repo, base.tree, changed.tree);
		await snapshotOf(target, repo, old, head);
		const lists = [
			['mine/a.txt', 'mine/b.txt'],
			['mine/b.txt'],
			['copied/copy.txt'],
			['copied/source.txt', 'gone/one.txt'],
			['gone/source.txt'],
			['gone/two.txt'],
			['swap/x.txt'],
			['outside/a.txt'],
			['same/moved.txt', 'kind/link', 'mode/run.sh', 'old/7.txt', 'new/7.txt']
		];
		for (const [from, to] of [
			[base.tree, changed.tree],
			[old, head]
		] as const) {
			const whole = value(await readTreeDiff(target, from, to));
			// Within the limit renames and copies are found, past it only exact renames.
			const kinds = new Set(whole.map((f) => f.status));
			expect(kinds.has('copied')).toBe(to === changed.tree);
			for (const list of lists) {
				const paths = new Set(list.map(path));
				const around = value(await readTreeDiffAround(target, from, to, paths));
				expect(around.length).toBeGreaterThan(0);
				expect(around).toEqual(
					whole.filter(
						(f) =>
							(f.old !== undefined && paths.has(f.old.path)) ||
							(f.new !== undefined && paths.has(f.new.path))
					)
				);
			}
		}
		const mine = new Set([path('mine/a.txt'), path('mine/b.txt')]);
		const pairs = (files: readonly FileDiff[]) =>
			files.map((f) => [f.status, f.old?.path ?? null, f.new?.path ?? null]);
		// Among two paths alone git finds the rename the whole diff does not.
		expect(pairs(value(await readTreeDiff(target, old, head, mine)))).toEqual([
			['renamed', 'mine/a.txt', 'mine/b.txt']
		]);
		const around = value(await readTreeDiffAround(target, old, head, mine));
		expect(pairs(around)).toEqual([
			['deleted', 'mine/a.txt', null],
			['added', null, 'mine/b.txt']
		]);
		// The whole diff's listing is read, never its patches.
		const small = value(parseByteSize(600 * 1024));
		expect(await readTreeDiff(target, old, head, undefined, small)).toMatchObject({
			ok: false,
			error: { kind: 'DiffTooLarge' }
		});
		expect(value(await readTreeDiffAround(target, old, head, mine, small))).toEqual(around);
	});

	it('applies one tree’s change to another in the store, naming the files that conflict', async () => {
		const repo = await emptyRepo();
		await repo.write('a.txt', 'one\ntwo\nthree\n');
		await repo.write('b.txt', 'b\n');
		const base = (await repo.commit('base')).tree;
		await repo.write('a.txt', 'one\nmine\nthree\n');
		await repo.write('b.txt', 'b, mine\n');
		const ours = (await repo.commit('ours')).tree;
		await repo.git('checkout', '--quiet', 'HEAD~1');
		await repo.write('a.txt', 'one\ntheirs\nthree\n');
		await repo.write('c.txt', 'c\n');
		const theirs = (await repo.commit('theirs')).tree;
		const target = await store();
		await snapshotOf(target, repo, base, ours);
		await snapshotOf(target, repo, base, theirs);
		const { before, after } = await listingsAround([repo.dir], async () => {
			const merged = value(await mergeTrees(target, base, ours, theirs));
			expect([...merged.conflicted]).toEqual(['a.txt']);
			const changes = value(await readTreeDiff(target, ours, merged.tree));
			expect(changes.map((f) => f.path)).toEqual(['a.txt', 'c.txt']);
		});
		expect(after).toEqual(before);
		const clean = value(await mergeTrees(target, base, base, theirs));
		expect(clean.conflicted.size).toBe(0);
		expect(clean.tree).toBe(theirs);
	});
});
