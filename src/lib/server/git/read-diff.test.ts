import { join } from 'node:path';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { describe, expect, it } from 'vitest';
import type { FileDiff } from '#lib/core/diff/file-diff.ts';
import { parseTreeId } from '#lib/core/tree-id.tiny.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import {
	awkwardChanges,
	emptyFileAdded,
	latin1Content,
	sha256Repository
} from '../../../../tests/support/diff-fixtures.ts';
import { emptyRepo, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../tests/support/git-repo.ts';
import { describeDiffOutputError } from '#lib/core/diff/diff-output-error.ts';
import { readDiff, readDiffListingDirect, runDiffTree } from './read-diff.ts';
import { describeGitError, runGit } from './run-git.ts';

function byteSize(value: number): ByteSize {
	const parsed = parseByteSize(value);
	if (!parsed.ok) throw new Error(`Not a byte size: ${String(value)}`);
	return parsed.value;
}

async function diffOf(fixture: typeof awkwardChanges): Promise<readonly FileDiff[]> {
	const repo = await useFixture(fixture);
	const base = await repo.snapshot('base');
	const head = await repo.snapshot('head');
	const result = await readDiff(repo.dir, base.tree, head.tree);
	if (!result.ok) throw new Error(`readDiff failed: ${result.error.kind}`);
	return result.value;
}

describe('readDiff', () => {
	it('reads output up to its limit, and stops git past it with DiffTooLarge', async () => {
		const repo = await useFixture(emptyFileAdded);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const whole = await runDiffTree(repo.dir, base.tree, head.tree);
		if (!whole.ok) throw new Error(`runDiffTree failed: ${whole.error.kind}`);
		const size = whole.value.byteLength;
		const fits = await readDiff(repo.dir, base.tree, head.tree, byteSize(size));
		expect(fits.ok).toBe(true);
		const over = await readDiff(repo.dir, base.tree, head.tree, byteSize(size - 1));
		expect(over).toEqual({
			ok: false,
			error: { kind: 'DiffTooLarge', limit: size - 1, read: size }
		});
	});

	it('reads every awkward kind of change from a real repository', async () => {
		const files = await diffOf(awkwardChanges);
		const summary = Object.fromEntries(
			files.map((f) => [
				f.path,
				[
					f.status,
					f.content.kind === 'text' ? f.content.hunks.length : f.content.kind,
					f.old?.path ?? null
				]
			])
		);
		expect(summary).toEqual({
			'added.txt': ['added', 1, null],
			'assets/logo.png': ['added', 'binary', null],
			'becomes-link.txt': ['type-changed', 2, 'becomes-link.txt'],
			'becomes-submodule': ['type-changed', 'submodule', 'becomes-submodule'],
			'binary.bin': ['modified', 'binary', 'binary.bin'],
			'copy-source.txt': ['modified', 1, 'copy-source.txt'],
			'copy-target.txt': ['copied', 0, 'copy-source.txt'],
			'crlf.txt': ['modified', 1, 'crlf.txt'],
			'deleted.txt': ['deleted', 1, 'deleted.txt'],
			'edited-after.txt': ['renamed', 1, 'edited-before.txt'],
			'empty-deleted': ['deleted', 0, 'empty-deleted'],
			'long-line.txt': ['modified', 1, 'long-line.txt'],
			'mode.sh': ['modified', 0, 'mode.sh'],
			'modified.txt': ['modified', 2, 'modified.txt'],
			'no-newline.txt': ['modified', 1, 'no-newline.txt'],
			'odd names/new\nline.txt': ['added', 1, null],
			'odd names/tab\there.txt': ['added', 1, null],
			'odd names/ünïcödé "quoted".txt': ['renamed', 0, 'odd names/with space.txt'],
			'renamed-after.txt': ['renamed', 0, 'renamed-before.txt'],
			'separators.js': ['modified', 6, 'separators.js'],
			'vendor/added': ['added', 'submodule', null],
			'vendor/lib': ['modified', 'submodule', 'vendor/lib']
		});
	});

	it('gives the same diff for commit ids as for their trees', async () => {
		const repo = await useFixture(emptyFileAdded);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const byTree = await readDiff(repo.dir, base.tree, head.tree);
		const byCommit = await readDiff(repo.dir, base.commit, head.commit);
		expect(byCommit).toEqual(byTree);
		expect(byTree.ok && byTree.value.map((f) => [f.status, f.path, f.content])).toEqual([
			['added', 'empty', { kind: 'text', hunks: [] }]
		]);
	});

	it('reads a SHA-256 repository', async () => {
		const [file] = await diffOf(sha256Repository);
		expect(file?.new?.blob).toHaveLength(64);
	});

	it('reads two equal trees as no changes', async () => {
		const repo = await useFixture(emptyFileAdded);
		const head = await repo.snapshot('head');
		expect(await readDiff(repo.dir, head.tree, head.tree)).toEqual({ ok: true, value: [] });
	});

	it('is not affected by repository settings that change diff output', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const before = await readDiff(repo.dir, base.tree, head.tree);
		for (const [key, value] of [
			['diff.noprefix', 'true'],
			['diff.mnemonicPrefix', 'true'],
			['diff.renames', 'false'],
			['diff.algorithm', 'patience'],
			['diff.context', '10'],
			['diff.suppressBlankEmpty', 'true'],
			['core.quotePath', 'false'],
			['color.ui', 'always'],
			['diff.external', 'false'],
			['diff.indentHeuristic', 'false'],
			['diff.interHunkContext', '10'],
			['diff.relative', 'true'],
			['diff.ignoreSubmodules', 'all'],
			['core.bigFileThreshold', '10'],
			['diff.custom.xfuncname', '^  filler'],
			['diff.custom.binary', 'true'],
			['core.attributesFile', join(repo.dir, 'more-attributes')]
		] as const) {
			await repo.git('config', key, value);
		}
		expect(await readDiff(repo.dir, base.tree, head.tree)).toEqual(before);
	});

	it('is not affected by attributes in the work tree, info/attributes or core.attributesFile', async () => {
		const repo = await useFixture(awkwardChanges);
		const base = await repo.snapshot('base');
		const head = await repo.snapshot('head');
		const before = await readDiff(repo.dir, base.tree, head.tree);
		await repo.write('.gitattributes', '*.txt -diff\n*.js diff=custom\n');
		await repo.write('odd names/.gitattributes', '* binary\n');
		await repo.write('.git/info/attributes', 'modified.txt binary\n*.bin diff\n*.sh -text\n');
		await repo.write('more-attributes', 'crlf.txt -diff\n');
		await repo.git('config', 'core.attributesFile', join(repo.dir, 'more-attributes'));
		await repo.git('config', 'diff.custom.xfuncname', '^  filler');
		expect(await readDiff(repo.dir, base.tree, head.tree)).toEqual(before);
	});

	it('is not affected by attributes committed in the trees it compares', async () => {
		const repo = await emptyRepo();
		await repo.write('.gitattributes', '*.txt -diff\n');
		await repo.write('t.txt', 'one\n');
		const base = await repo.commit('base');
		await repo.write('t.txt', 'two\n');
		const head = await repo.commit('head');
		const result = await readDiff(repo.dir, base.tree, head.tree);
		const [file] = result.ok ? result.value : [];
		expect(file?.content.kind === 'text' && file.content.hunks[0]?.lines.length).toBe(2);
	});

	it('reads a repository whose path holds quotes, backslashes, colons and a newline', async () => {
		const outer = await emptyRepo();
		const repo = await GitRepo.init(absolutePath(join(outer.dir, 'odd "dir"\\:\nname')));
		await repo.write('t.txt', 'one\n');
		const base = await repo.commit('base');
		await repo.write('t.txt', 'two\n');
		const head = await repo.commit('head');
		const result = await readDiff(repo.dir, base.tree, head.tree);
		expect(result.ok && result.value.map((f) => f.path)).toEqual(['t.txt']);
	});

	it('keeps the bytes of lines that are not UTF-8, so two that differ only in one are two', async () => {
		const [file] = await diffOf(latin1Content);
		const hunk = file?.content.kind === 'text' ? file.content.hunks[0] : undefined;
		expect(hunk?.lines.map((l) => [l.kind, l.text])).toEqual([
			['deleted', 'caf\udce9'],
			['added', 'caf\udce8'],
			['context', 'na\udcefve']
		]);
	});

	it('explains an invalid filename on either side of a rename without checking it out', async () => {
		const repo = await emptyRepo();
		await repo.write('good.txt', 'one\n');
		const good = await repo.commit('base');
		const blob = (await repo.git('rev-parse', 'HEAD:good.txt')).trim();
		// Feed the bytes straight to Git. No invalid name reaches the filesystem.
		const made = await runGit({
			cwd: repo.dir,
			args: ['mktree', '-z'],
			input: Buffer.from(`100644 blob ${blob}\tcaf\xe9.txt\0`, 'latin1')
		});
		if (!made.ok) throw new Error(describeGitError(made.error));
		const bad = parseTreeId(made.value.stdout.toString().trim());
		if (!bad.ok) throw new Error('Invalid tree');
		for (const [from, to] of [
			[good.tree, bad.value],
			[bad.value, good.tree]
		] as const) {
			for (const result of [
				await readDiff(repo.dir, from, to),
				await readDiffListingDirect(repo.dir, from, to, 'sha1')
			]) {
				if (result.ok || result.error.kind !== 'NonUtf8Path')
					throw new Error('Expected a filename error');
				expect(describeDiffOutputError(result.error)).toContain('caf\\xE9.txt is not valid UTF-8');
			}
		}
	});

	it('reports a tree the repository does not have', async () => {
		const repo = await emptyRepo();
		const missing = parseTreeId('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
		const other = parseTreeId('a'.repeat(40));
		if (!missing.ok || !other.ok) throw new Error('bad test ids');
		const result = await readDiff(repo.dir, other.value, missing.value);
		expect(result.ok ? undefined : result.error.kind).toBe('BadRevision');
	});

	describe('in a blobless partial clone', () => {
		/** A repository with a base and a head commit, and a blobless bare clone of it over file://. */
		async function blobless(): Promise<{
			readonly origin: GitRepo;
			readonly clone: GitRepo;
			readonly base: CommitId;
			readonly head: CommitId;
		}> {
			const origin = await emptyRepo();
			await origin.git('config', 'uploadpack.allowFilter', 'true');
			await origin.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
			await origin.write('a.txt', 'one\ntwo\nthree\n');
			await origin.write('moved-from.txt', 'some\nlines\nto\nmove\n');
			const base = (await origin.commit('base')).commit;
			await origin.write('a.txt', 'one\n2\nthree\nfour\n');
			await origin.remove('moved-from.txt');
			await origin.write('moved-to.txt', 'some\nlines\nto\nmove\n');
			const head = (await origin.commit('head')).commit;
			const holder = await emptyRepo();
			const dir = absolutePath(join(holder.dir, 'clone.git'));
			await origin.git(
				'clone',
				'--quiet',
				'--bare',
				'--filter=blob:none',
				`file://${origin.dir}`,
				dir
			);
			return { origin, clone: GitRepo.open(dir), base, head };
		}

		it('fetches the blobs it needs from the promisor remote, and the diff is the same', async () => {
			const { origin, clone, base, head } = await blobless();
			// The clone has the commits and trees, but none of the file contents.
			const missing = await clone.git('rev-list', '--objects', '--missing=print', head);
			expect(missing.match(/^\?/gm)?.length).toBeGreaterThan(0);
			// Settings of the clone that would change the diff still do not apply.
			await clone.git('config', 'core.bigFileThreshold', '1');
			await clone.git('config', 'diff.renames', 'false');
			const expected = await runDiffTree(origin.dir, base, head);
			const actual = await runDiffTree(clone.dir, base, head);
			expect(actual.ok && actual.value.toString('utf8')).toBe(
				expected.ok && expected.value.toString('utf8')
			);
			const files = await readDiff(clone.dir, base, head);
			expect(files.ok && files.value.map((f) => [f.status, f.path])).toEqual([
				['modified', 'a.txt'],
				['renamed', 'moved-to.txt']
			]);
		});

		it('says an object could not be read when the remote cannot supply it', async () => {
			const { origin, clone, base, head } = await blobless();
			await clone.git('config', 'remote.origin.url', `file://${origin.dir}/nowhere`);
			const result = await readDiff(clone.dir, base, head);
			expect(result.ok ? undefined : result.error.kind).toBe('MissingObject');
			if (!result.ok && result.error.kind === 'MissingObject') {
				expect(describeGitError(result.error)).toMatch(
					/^git could not read the object [0-9a-f]{40}: it is not in the repository/
				);
			}
		});
	});
});
