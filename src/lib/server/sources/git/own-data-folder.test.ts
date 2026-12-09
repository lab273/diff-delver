/**
 * diff delver's own data folder inside the repository it reviews (DESIGN 3.2):
 * its database, stores and files are never part of a snapshot of uncommitted
 * changes, nor of the cheap checks that say whether the source changed, however
 * the folder is reached; and a repository without it inside is as before.
 */
import { randomIds } from '#lib/server/system.ts';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { listSnapshotPaths, readSnapshotFile } from '../../store/index.ts';
import { testDaemon } from '../../../../../tests/support/daemons.ts';
import { emptyRepo, tempDirectory } from '../../../../../tests/support/fixture-repos.ts';
import { absolutePath, type GitRepo } from '../../../../../tests/support/git-repo.ts';
import { changesOf, value } from '../../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp, reportIn } from '../../../../../tests/support/mcp-client.ts';
import { reviewer, type Reviewer } from '../../../../../tests/support/reviewer-git.ts';
import {
	describeGitSourceError,
	locateRepository,
	snapshotGitSource,
	sourceHasChanges,
	sourceIdentity,
	suggestSource
} from './index.ts';

function path(text: string): RepoPath {
	return value(parseRepoPath(text));
}

/** A repository with one commit, and a change of its own to review. */
async function repositoryWithAChange(): Promise<GitRepo> {
	const repo = await emptyRepo();
	await repo.write('app.txt', 'one\n');
	await repo.commit('base');
	await repo.write('app.txt', 'one\ntwo\n');
	return repo;
}

/** Writes into a data folder what a daemon keeps there: a database, a store, a lockfile. */
async function daemonLikeFiles(folder: string, round: string): Promise<void> {
	await mkdir(join(folder, 'stores', 'x.git', 'objects'), { recursive: true });
	await writeFile(join(folder, 'diff-delver.sqlite'), `database ${round}\n`);
	await writeFile(join(folder, 'stores', 'x.git', 'objects', round), `object ${round}\n`);
	await writeFile(join(folder, 'daemon.lock'), `lock ${round}\n`);
}

async function snapshotOf(
	repo: GitRepo,
	source: string,
	who: Reviewer,
	dataDirectory: AbsolutePath
) {
	const located = value(await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory }));
	const spec = value(parseGitSourceSpec(source));
	return snapshotGitSource(dataDirectory, located, spec, randomIds.snapshotId());
}

describe('a data folder inside the reviewed repository', () => {
	it('is in no snapshot of the working tree or the index, at any depth', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		const dataDirectory = absolutePath(join(repo.dir, 'tools', 'deep', 'data'));
		await mkdir(dataDirectory, { recursive: true });
		await daemonLikeFiles(dataDirectory, 'first');

		const working = value(await snapshotOf(repo, 'working-tree', who, dataDirectory));
		expect(await changesOf(working.snapshot)).toEqual({ 'app.txt': 'modified' });
		const paths = value(await listSnapshotPaths(working.snapshot, 'new')).map((e) => e.path);
		expect(paths).toEqual([path('app.txt')]);
		expect(working.leftOut).toEqual([]);

		// Staged by mistake, it is still no change, and the real staged change is.
		await repo.git('add', '--force', '--', 'tools', 'app.txt');
		const staged = value(await snapshotOf(repo, 'staged', who, dataDirectory));
		expect(await changesOf(staged.snapshot)).toEqual({ 'app.txt': 'modified' });
		const stagedAgain = value(await snapshotOf(repo, 'working-tree', who, dataDirectory));
		expect(await changesOf(stagedAgain.snapshot)).toEqual({ 'app.txt': 'modified' });
	});

	it('keeps what is committed in it as the repository has it, and leaves out every change to it', async () => {
		const repo = await emptyRepo();
		const who = await reviewer();
		await repo.write('app.txt', 'one\n');
		await repo.write('data/notes.txt', 'committed by the repository\n');
		await repo.write('data/removed.txt', 'committed, then deleted\n');
		await repo.commit('base');
		const dataDirectory = absolutePath(join(repo.dir, 'data'));
		await repo.write('data/notes.txt', 'changed by someone\n');
		await repo.remove('data/removed.txt');
		await daemonLikeFiles(dataDirectory, 'first');
		await repo.write('app.txt', 'one\ntwo\n');

		const taken = value(await snapshotOf(repo, 'working-tree', who, dataDirectory));
		expect(await changesOf(taken.snapshot)).toEqual({ 'app.txt': 'modified' });
		const notes = value(await readSnapshotFile(taken.snapshot, 'new', path('data/notes.txt')));
		expect(Buffer.from(notes.bytes).toString('utf8')).toBe('committed by the repository\n');
		const paths = value(await listSnapshotPaths(taken.snapshot, 'new')).map((e) => e.path);
		expect(paths).toEqual([path('app.txt'), path('data/notes.txt'), path('data/removed.txt')]);
	});

	it('is found through a symbolic link to it', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		await mkdir(join(repo.dir, '.diff-delver'));
		const elsewhere = await tempDirectory();
		const link = absolutePath(join(elsewhere, 'data'));
		await symlink(join(repo.dir, '.diff-delver'), link);
		await daemonLikeFiles(link, 'first');

		const taken = value(await snapshotOf(repo, 'working-tree', who, link));
		expect(await changesOf(taken.snapshot)).toEqual({ 'app.txt': 'modified' });
		const located = value(
			await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory: link })
		);
		expect(located.ownData).toEqual({ kind: 'inside', path: path('.diff-delver') });
	});

	it('does not make the source look changed when diff delver writes to it', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		const dataDirectory = absolutePath(join(repo.dir, 'data'));
		await mkdir(dataDirectory);
		const located = value(await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory }));
		const working = value(parseGitSourceSpec('working-tree'));
		const staged = value(parseGitSourceSpec('staged'));

		const before = value(await sourceIdentity(located, working));
		const stagedBefore = value(await sourceIdentity(located, staged));
		await daemonLikeFiles(dataDirectory, 'first');
		await daemonLikeFiles(dataDirectory, 'second');
		await repo.git('add', '--force', '--', 'data');
		expect(value(await sourceIdentity(located, working))).toBe(before);
		expect(value(await sourceIdentity(located, staged))).toBe(stagedBefore);

		// With nothing else to review, there is nothing.
		await repo.write('app.txt', 'one\n');
		expect(value(await sourceHasChanges(located, working))).toBe(false);
		expect(value(await sourceHasChanges(located, staged))).toBe(false);
		await repo.write('app.txt', 'one\nthree\n');
		expect(value(await sourceIdentity(located, working))).not.toBe(before);
		expect(value(await sourceHasChanges(located, working))).toBe(true);
	});

	it('is the only thing left out: a data folder elsewhere, or around the repository, changes nothing', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		await repo.write('data/untracked.txt', 'the repository’s own, not diff delver’s\n');
		const outside = await tempDirectory();
		const taken = value(await snapshotOf(repo, 'working-tree', who, outside));
		expect(await changesOf(taken.snapshot)).toEqual({
			'app.txt': 'modified',
			'data/untracked.txt': 'added'
		});
		const located = value(
			await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory: outside })
		);
		expect(located.ownData).toEqual({ kind: 'outside' });
		// A data folder that holds the repository holds none of its own files in it.
		const around = absolutePath(join(repo.dir, '..'));
		const within = value(
			await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory: around })
		);
		expect(within.ownData).toEqual({ kind: 'outside' });
	});

	it('refuses uncommitted changes when it is the top of the working tree, and still opens a commit', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		for (const source of ['working-tree', 'staged']) {
			const refused = await snapshotOf(repo, source, who, repo.dir);
			expect(refused.ok ? 'taken' : refused.error.kind).toBe('DataFolderIsWorkTree');
			if (!refused.ok) {
				expect(describeGitSourceError(refused.error)).toContain(
					'Give diff delver a data folder outside the repository'
				);
			}
		}
		const commit = value(await snapshotOf(repo, 'HEAD', who, repo.dir));
		expect(await changesOf(commit.snapshot)).toEqual({ 'app.txt': 'added' });
	});

	it('offers commits and branches at the start when it is the top of the working tree', async () => {
		const repo = await emptyRepo();
		const who = await reviewer();
		await repo.write('app.txt', 'one\n');
		await repo.commit('base');
		await repo.git('checkout', '--quiet', '-b', 'feature-x');
		await repo.write('x.txt', 'x\n');
		await repo.commit('feature work');
		await repo.write('app.txt', 'edited\n');
		await daemonLikeFiles(repo.dir, 'first');

		const suggested = value(
			await suggestSource(repo.dir, { gitEnv: who.gitEnv, dataDirectory: repo.dir })
		).suggestion;
		expect(suggested.kind === 'one' ? suggested.candidate.description : suggested.kind).toBe(
			'feature-x compared with main (1 file)'
		);
	});

	it('is placed by its real path when it does not exist yet, under a symbolic link', async () => {
		const repo = await repositoryWithAChange();
		const who = await reviewer();
		const elsewhere = await tempDirectory();
		const link = join(elsewhere, 'checkout');
		await symlink(repo.dir, link);
		const notYetMade = absolutePath(join(link, 'not', 'yet', 'data'));
		const located = value(
			await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory: notYetMade })
		);
		expect(located.ownData).toEqual({ kind: 'inside', path: path('not/yet/data') });
	});

	it('is left out on a branch with no commits yet, uncommitted or staged', async () => {
		const repo = await emptyRepo();
		const who = await reviewer();
		await repo.write('app.txt', 'one\n');
		const dataDirectory = absolutePath(join(repo.dir, 'data'));
		await daemonLikeFiles(dataDirectory, 'first');

		const working = value(await snapshotOf(repo, 'working-tree', who, dataDirectory));
		expect(await changesOf(working.snapshot)).toEqual({ 'app.txt': 'added' });

		// Staged by mistake beside the real file, it is still no change.
		await repo.git('add', '--force', '--', 'data', 'app.txt');
		const staged = value(await snapshotOf(repo, 'staged', who, dataDirectory));
		expect(await changesOf(staged.snapshot)).toEqual({ 'app.txt': 'added' });
		const paths = value(await listSnapshotPaths(staged.snapshot, 'new')).map((e) => e.path);
		expect(paths).toEqual([path('app.txt')]);
		const located = value(await locateRepository(repo.dir, { gitEnv: who.gitEnv, dataDirectory }));
		expect(value(await sourceHasChanges(located, value(parseGitSourceSpec('staged'))))).toBe(true);
	});

	it('is not shown to an agent, whose manifest and files hold only the repository’s', async () => {
		const repo = await repositoryWithAChange();
		const dataDirectory = absolutePath(join(repo.dir, 'review-data'));
		await mkdir(dataDirectory);
		const daemon = await testDaemon({ dataDirectory });
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
		// The daemon has written its own files there by now.
		expect(await readdir(dataDirectory)).toContain('stores');

		const manifest = await session.call('get_manifest', { report });
		expect(manifest.text).toContain('app.txt');
		expect(manifest.text).not.toContain('review-data');
		expect(manifest.text).not.toContain('sqlite');
		const database = await session.call('get_file', {
			report,
			path: 'review-data/diff-delver.sqlite'
		});
		expect(database.refused).toBe(true);
		const app = await session.call('get_file', { report, path: 'app.txt' });
		expect(app.text).toContain('two');
	});
});
