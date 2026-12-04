import { rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	branchName,
	isRemoteBranch,
	parseBranchRef,
	type BranchRef
} from '#lib/core/history/branch-ref.tiny.ts';
import { parseByteSize } from '#lib/core/byte-size.tiny.ts';
import { fileCountOf } from '#lib/core/file-count.tiny.ts';
import { NO_BINARY_FILES, type BinaryFiles } from '#lib/core/reports/diff-size.ts';
import { listingsAround } from '../../../../../tests/support/directory-listing.ts';
import { emptyRepo, tempDirectory } from '../../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../../tests/support/git-repo.ts';
import { value } from '../../../../../tests/support/git-source-helpers.ts';
import { partialClone } from '../../../../../tests/support/partial-clone.ts';
import { reviewer } from '../../../../../tests/support/reviewer-git.ts';
import {
	BRANCHES_SHOWN,
	COMMITS_PER_PAGE,
	lastFetch,
	listBranches,
	listCommits,
	rangeSize,
	remotesOf,
	trackedBranches
} from './history.ts';
import { locateRepository } from './index.ts';

function ref(name: string): BranchRef {
	return value(parseBranchRef(name));
}

/** Bytes no git takes for text: a NUL among them. */
function bytes(length: number): Uint8Array {
	return Uint8Array.from({ length }, (_, i) => (i === 0 ? 0 : (i * 7 + length) % 256));
}

/** Binary files counted, as [files, bytes], and [files, before, after] for those changed. */
function binaryFiles(counts: {
	added?: [number, number];
	removed?: [number, number];
	changed?: [number, number, number];
}): BinaryFiles {
	const [added = 0, addedBytes = 0] = counts.added ?? [];
	const [removed = 0, removedBytes = 0] = counts.removed ?? [];
	const [changed = 0, before = 0, after = 0] = counts.changed ?? [];
	return {
		added: { files: fileCountOf(added), bytes: value(parseByteSize(addedBytes)) },
		removed: { files: fileCountOf(removed), bytes: value(parseByteSize(removedBytes)) },
		changed: {
			files: fileCountOf(changed),
			before: value(parseByteSize(before)),
			after: value(parseByteSize(after))
		}
	};
}

/** The time git's fixture dates give the commit made `n`-th, from 0. */
function fixtureTime(n: number): number {
	return (1_700_000_000 + n * 60) * 1000;
}

/**
 * main: three commits, the second renaming a file and adding a binary one,
 * then a merge of `side`; `feature` from main's second commit with two more,
 * checked out; a bare `origin` with main and `prices`, fetched.
 */
async function shop(): Promise<{ repo: GitRepo; server: GitRepo }> {
	const server = GitRepo.open(absolutePath(join(await tempDirectory(), 'server.git')));
	const repo = await emptyRepo();
	await repo.git('init', '--quiet', '--bare', '--initial-branch=main', server.dir);
	await repo.write('cart.txt', 'one\ntwo\n');
	await repo.commit('Start the shop');
	await repo.move('cart.txt', 'basket.txt');
	await repo.write('basket.txt', 'one\ntwo\nthree\n');
	await repo.write('logo.png', new Uint8Array([0x89, 0x50, 0, 1, 2]));
	await repo.commit('Rename the cart');
	await repo.git('checkout', '--quiet', '-b', 'feature');
	await repo.write('sale.txt', 'sale\n');
	await repo.commit('Add a sale');
	await repo.write('sale.txt', 'sale\nbig\n');
	await repo.commit('Make the sale big');
	await repo.git('checkout', '--quiet', '-b', 'side', 'main');
	await repo.write('side.txt', 'a\nb\n');
	await repo.commit('Work on the side');
	await repo.git('checkout', '--quiet', 'main');
	await repo.write('basket.txt', 'one\n');
	await repo.commit('Shorten the basket');
	await repo.git('merge', '--quiet', '--no-ff', '-m', 'Merge the side', 'side');
	// Pushed by address, so that only the fetch below makes the remote-tracking branches.
	await repo.git('push', '--quiet', server.dir, 'main', 'main:prices');
	await repo.git('remote', 'add', 'origin', server.dir);
	await repo.git('fetch', '--quiet', 'origin');
	await repo.git('remote', 'set-head', 'origin', 'main');
	await repo.git('branch', '--quiet', '-D', 'side');
	await repo.git('checkout', '--quiet', 'feature');
	return { repo, server };
}

async function located(repo: GitRepo, gitEnv: Readonly<Record<string, string>>) {
	return value(await locateRepository(repo.dir, { gitEnv }));
}

/** Runs `work` and expects the repository to be exactly as it was. */
async function readOnly<T>(repo: GitRepo, work: () => Promise<T>): Promise<T> {
	const { before, after, result } = await listingsAround([repo.dir], work);
	expect(after).toEqual(before);
	return result;
}

describe('a repository’s branches', () => {
	it('lists local branches, remote ones with no local branch and the main branch, the checked-out one first', async () => {
		const { repo } = await shop();
		const found = await located(repo, (await reviewer()).gitEnv);
		const branches = value(await readOnly(repo, () => listBranches(found, '')));
		expect(branches.main).toBe('refs/remotes/origin/main');
		expect(branches.shown.map((b) => [branchName(b.ref), b.current, b.main, b.ahead])).toEqual([
			['feature', true, false, 2],
			['main', false, false, 0],
			['origin/main', false, true, 0],
			['origin/prices', false, false, 0]
		]);
		expect(branches.matching).toBe(4);
		expect(branches.remotes).toEqual(['origin']);
		const tracked = value(await readOnly(repo, () => trackedBranches(found)));
		expect(tracked.map((t) => [t.ref, t.commit])).toEqual([
			['refs/remotes/origin/main', (await repo.git('rev-parse', 'origin/main')).trim()],
			['refs/remotes/origin/prices', (await repo.git('rev-parse', 'origin/prices')).trim()]
		]);
		const feature = branches.shown[0];
		expect(feature?.committedAt).toBe(fixtureTime(3));
		const found2 = value(await listBranches(found, 'PRI'));
		expect(found2.shown.map((b) => b.ref)).toEqual(['refs/remotes/origin/prices']);
	});

	it('counts what a local main has that the remote main branch lacks, as for any branch', async () => {
		const { repo } = await shop();
		await repo.git('checkout', '--quiet', 'main');
		await repo.write('later.txt', 'later\n');
		await repo.commit('Not pushed yet');
		const found = await located(repo, (await reviewer()).gitEnv);
		const branches = value(await listBranches(found, ''));
		expect(branches.main).toBe('refs/remotes/origin/main');
		// One branch is the main branch: the one the counts are against.
		expect(
			branches.shown.map((b) => [branchName(b.ref), isRemoteBranch(b.ref), b.main, b.ahead])
		).toEqual([
			['main', false, false, 1],
			['origin/main', true, true, 0],
			['origin/prices', true, false, 0],
			['feature', false, false, 2]
		]);
		const page = value(await listCommits(found, ref('refs/heads/main'), undefined, branches.main));
		expect(page.commits.map((c) => [c.subject, c.onMain]).slice(0, 2)).toEqual([
			['Not pushed yet', false],
			['Merge the side', true]
		]);

		// A local branch named as the remote's main is, and one named HEAD, are listed
		// beside the ones they read like, each under its own full name.
		const tip = (await repo.git('rev-parse', 'feature')).trim();
		await repo.git('update-ref', 'refs/heads/origin/main', tip);
		await repo.git('update-ref', 'refs/heads/HEAD', tip);
		const alike = value(await listBranches(found, ''));
		expect(alike.shown.map((b) => b.ref).toSorted()).toEqual([
			'refs/heads/HEAD',
			'refs/heads/feature',
			'refs/heads/main',
			'refs/heads/origin/main',
			'refs/remotes/origin/main',
			'refs/remotes/origin/prices'
		]);
		const local = value(await listCommits(found, ref('refs/heads/HEAD'), undefined, branches.main));
		expect(local.commits[0]?.subject).toBe('Make the sale big');
	});

	it('shows a bounded number of many branches, keeps every name exact and never reads one as an option', async () => {
		const repo = await emptyRepo();
		await repo.write('a.txt', 'a\n');
		const { commit } = await repo.commit('Start');
		for (let i = 0; i < BRANCHES_SHOWN + 10; i += 1) {
			await repo.git('update-ref', `refs/heads/b-${String(i).padStart(2, '0')}`, commit);
		}
		await repo.git('update-ref', 'refs/heads/-rf', commit);
		await repo.git('update-ref', 'refs/heads/fix‮evil', commit);
		await repo.write('b.txt', 'b\n');
		await repo.commit('Later');
		await repo.git('branch', 'b-newest');
		const found = await located(repo, (await reviewer()).gitEnv);
		const branches = value(await readOnly(repo, () => listBranches(found, '')));
		expect(branches.shown).toHaveLength(BRANCHES_SHOWN);
		expect(branches.matching).toBe(BRANCHES_SHOWN + 14);
		expect(branches.main).toBe('refs/heads/main');
		expect(branches.shown.slice(0, 2).map((b) => b.ref)).toEqual([
			'refs/heads/main',
			'refs/heads/b-newest'
		]);
		const odd = value(await listBranches(found, 'rf'));
		expect(odd.shown.map((b) => b.ref)).toEqual(['refs/heads/-rf']);
		const page = value(
			await readOnly(repo, () =>
				listCommits(found, ref('refs/heads/-rf'), undefined, branches.main)
			)
		);
		expect(page.commits.map((c) => c.subject)).toEqual(['Start']);
		const hidden = value(await listBranches(found, 'evil'));
		expect(hidden.shown.map((b) => b.ref)).toEqual(['refs/heads/fix‮evil']);
	});
});

describe('a branch’s commits', () => {
	it('lists first parents newest first, each with its size, a merge against its first parent', async () => {
		const { repo } = await shop();
		const found = await located(repo, (await reviewer()).gitEnv);
		const main = ref('refs/remotes/origin/main');
		const page = value(
			await readOnly(repo, () => listCommits(found, ref('refs/heads/main'), undefined, main))
		);
		expect(
			page.commits.map((c) => [
				c.subject,
				c.merge,
				c.parent.kind,
				c.size?.files,
				c.size?.added,
				c.size?.removed,
				c.onMain
			])
		).toEqual([
			['Merge the side', true, 'commit', 1, 2, 0, true],
			['Shorten the basket', false, 'commit', 1, 0, 2, true],
			// The rename is one file, with its one new line; the binary file has no lines.
			['Rename the cart', false, 'commit', 2, 1, 0, true],
			['Start the shop', false, 'none', 1, 2, 0, true]
		]);
		expect(page.next).toBeUndefined();
		const first = page.commits[0];
		expect(first?.author).toBe('Fixture Author');
		expect(first?.committedAt).toBe(fixtureTime(6));
	});

	it('marks which of a branch’s commits are its own, and measures a run of them', async () => {
		const { repo } = await shop();
		const found = await located(repo, (await reviewer()).gitEnv);
		const main = ref('refs/remotes/origin/main');
		const page = value(await listCommits(found, ref('refs/heads/feature'), undefined, main));
		expect(page.commits.map((c) => [c.subject, c.onMain])).toEqual([
			['Make the sale big', false],
			['Add a sale', false],
			['Rename the cart', true],
			['Start the shop', true]
		]);
		const [newest, , , oldest] = page.commits;
		if (newest === undefined || oldest === undefined) throw new Error('missing commits');
		const run = value(await readOnly(repo, () => rangeSize(found, undefined, newest.commit)));
		expect(run).toEqual({
			files: 3,
			added: 5,
			removed: 0,
			tests: { added: 0, removed: 0 },
			// logo.png, five bytes.
			binary: binaryFiles({ added: [1, 5] })
		});
		const own = page.commits[2]?.commit;
		expect(value(await rangeSize(found, own, newest.commit))).toEqual({
			files: 1,
			added: 2,
			removed: 0,
			tests: { added: 0, removed: 0 },
			binary: NO_BINARY_FILES
		});
	});

	it('counts the lines of files whose paths say they are tests apart, a renamed one by its new path', async () => {
		const repo = await emptyRepo();
		await repo.write('src/cart.ts', 'one\ntwo\nthree\nfour\n');
		await repo.write('cart-checks.txt', 'a\nb\nc\nd\ne\nf\n');
		await repo.commit('Start');
		await repo.write('src/cart.ts', 'one\n2\nthree\nfour\n');
		await repo.write('src/cart.test.ts', 'it\nworks\n');
		await repo.git('rm', '--quiet', 'cart-checks.txt');
		await repo.write('cart.spec.txt', 'a\nb\nc\nd\ne\nF\n');
		await repo.commit('Test the cart');
		const found = await located(repo, (await reviewer()).gitEnv);
		const page = value(
			await readOnly(repo, () => listCommits(found, ref('refs/heads/main'), undefined, undefined))
		);
		expect(page.commits[0]?.size).toEqual({
			files: 3,
			added: 4,
			removed: 2,
			tests: { added: 3, removed: 1 },
			binary: NO_BINARY_FILES
		});
	});

	it('counts binary files added, removed and changed with their sizes, as a Delve does', async () => {
		const repo = await emptyRepo();
		await repo.write('a.txt', 'a\n');
		await repo.write('old.bin', bytes(7));
		await repo.write('logo.png', bytes(10));
		await repo.write('same.bin', bytes(3));
		await repo.write('mode.bin', bytes(4));
		await repo.commit('Start');
		await repo.git('rm', '--quiet', 'old.bin');
		await repo.write('logo.png', bytes(12));
		await repo.write('icons/new.png', bytes(20));
		await repo.write('icons/other.png', bytes(30));
		await repo.commit('Change the pictures');
		// Only renamed, or only made executable: no change to their bytes, so neither counts.
		await repo.move('same.bin', 'moved.bin');
		await repo.setExecutable('mode.bin', true);
		await repo.write('a.txt', 'a\nb\n');
		await repo.commit('Move one');
		const found = await located(repo, (await reviewer()).gitEnv);
		const page = value(
			await readOnly(repo, () => listCommits(found, ref('refs/heads/main'), undefined, undefined))
		);
		expect(page.commits.map((c) => [c.subject, c.size?.files, c.size?.binary])).toEqual([
			['Move one', 3, NO_BINARY_FILES],
			[
				'Change the pictures',
				4,
				binaryFiles({ added: [2, 50], removed: [1, 7], changed: [1, 10, 12] })
			],
			['Start', 5, binaryFiles({ added: [4, 24] })]
		]);
		const [newest, , oldest] = page.commits;
		if (newest === undefined || oldest === undefined) throw new Error('missing commits');
		expect(
			value(await readOnly(repo, () => rangeSize(found, oldest.commit, newest.commit)))?.binary
		).toEqual(binaryFiles({ added: [2, 50], removed: [1, 7], changed: [1, 10, 12] }));
	});

	it('counts a file the repository marks -diff by its lines, as a Delve does, not as binary', async () => {
		const repo = await emptyRepo();
		await repo.write('.gitattributes', '*.lock -diff\n');
		await repo.commit('Mark lockfiles');
		await repo.write('deps.lock', 'one\ntwo\nthree\n');
		await repo.commit('Add a lockfile');
		const found = await located(repo, (await reviewer()).gitEnv);
		const page = value(
			await readOnly(repo, () => listCommits(found, ref('refs/heads/main'), undefined, undefined))
		);
		const [newest] = page.commits;
		expect([newest?.size?.added, newest?.size?.binary]).toEqual([3, NO_BINARY_FILES]);
		if (newest === undefined) throw new Error('missing commit');
		const run = value(await readOnly(repo, () => rangeSize(found, undefined, newest.commit)));
		expect([run?.added, run?.binary]).toEqual([4, NO_BINARY_FILES]);
	});

	it('reads the sizes of a partial clone’s binary files without downloading any', async () => {
		const server = await emptyRepo();
		await server.git('config', 'uploadpack.allowFilter', 'true');
		await server.write('big.txt', 'x'.repeat(5_000));
		await server.commit('Start');
		await server.write('logo.png', bytes(10));
		await server.commit('Add a logo');
		await server.write('logo.png', bytes(12));
		await server.commit('Change the logo');
		const dir = absolutePath(join(await tempDirectory(), 'partial'));
		// Without a checkout, which would download big.txt.
		await server.git(
			'clone',
			'--quiet',
			'--no-checkout',
			'--filter=blob:limit=1000',
			`file://${server.dir}`,
			dir
		);
		const clone = GitRepo.open(dir);
		const found = await located(clone, (await reviewer()).gitEnv);
		// The first commit's diff needs big.txt, which was left behind, so the page has no sizes.
		const page = value(
			await readOnly(clone, () => listCommits(found, ref('refs/heads/main'), undefined, undefined))
		);
		expect(page.commits.map((c) => c.size)).toEqual([undefined, undefined, undefined]);
		// A run that does not touch it is measured, its binary files with their sizes.
		const [newest, , oldest] = page.commits;
		if (newest === undefined || oldest === undefined) throw new Error('missing commits');
		const run = value(await readOnly(clone, () => rangeSize(found, oldest.commit, newest.commit)));
		expect(run?.binary).toEqual(binaryFiles({ added: [1, 12] }));
	});

	it('comes a page at a time, each page starting where the last ended', async () => {
		const repo = await emptyRepo();
		const total = COMMITS_PER_PAGE + 7;
		for (let i = 0; i < total; i += 1) {
			await repo.write('n.txt', `${String(i)}\n`);
			await repo.commit(`Commit ${String(i)}`);
		}
		const found = await located(repo, (await reviewer()).gitEnv);
		const first = value(await listCommits(found, ref('refs/heads/main'), undefined, undefined));
		expect(first.commits).toHaveLength(COMMITS_PER_PAGE);
		expect(first.commits[0]?.subject).toBe(`Commit ${String(total - 1)}`);
		expect(first.commits.every((c) => !c.onMain)).toBe(true);
		const second = value(await listCommits(found, ref('refs/heads/main'), first.next, undefined));
		expect(second.commits.map((c) => c.subject)).toEqual(
			Array.from({ length: 7 }, (_, i) => `Commit ${String(6 - i)}`)
		);
		expect(second.next).toBeUndefined();
		expect(first.commits.at(-1)?.parent).toEqual({
			kind: 'commit',
			commit: second.commits[0]?.commit
		});

		// Compared with a branch at the first commit: a page says whether the next starts on it.
		await repo.git('branch', 'base', `main~${String(total - 1)}`);
		const base = ref('refs/heads/base');
		const own = value(await listCommits(found, ref('refs/heads/main'), undefined, base));
		expect(own.commits.every((c) => !c.onMain)).toBe(true);
		expect(own.next?.onMain).toBe(false);
		const rest = value(await listCommits(found, ref('refs/heads/main'), own.next, base));
		expect(rest.commits.map((c) => c.onMain)).toEqual([...Array<boolean>(6).fill(false), true]);

		// A branch with three commits of its own: the next page starts on the main branch,
		// and is listed as all on it without asking git again.
		await repo.git('checkout', '--quiet', '-b', 'feature');
		for (let i = 0; i < 3; i += 1) {
			await repo.write('f.txt', `${String(i)}\n`);
			await repo.commit(`Feature ${String(i)}`);
		}
		const main = ref('refs/heads/main');
		const top = value(await listCommits(found, ref('refs/heads/feature'), undefined, main));
		expect(top.commits.map((c) => c.onMain)).toEqual([
			...Array<boolean>(3).fill(false),
			...Array<boolean>(COMMITS_PER_PAGE - 3).fill(true)
		]);
		expect(top.next?.onMain).toBe(true);
		const below = value(await listCommits(found, ref('refs/heads/feature'), top.next, main));
		expect(below.commits).toHaveLength(10);
		expect(below.commits.every((c) => c.onMain)).toBe(true);
		const asked = value(
			await listCommits(
				found,
				ref('refs/heads/feature'),
				top.next === undefined ? undefined : { ...top.next, onMain: false },
				main
			)
		);
		expect(asked).toEqual(below);
	});

	it('lists a commit whose date git cannot read, between its neighbours, and the branch it is newest on', async () => {
		const repo = await emptyRepo();
		await repo.write('a.txt', 'a\n');
		const first = await repo.commit('Start');
		// A commit as another tool might write it: its committer line has no date.
		const tree = (await repo.git('rev-parse', `${first.commit}^{tree}`)).trim();
		const text = [
			`tree ${tree}`,
			`parent ${first.commit}`,
			'author Fixture Author <fixture@example.invalid> 1700000000 +0000',
			'committer Fixture Author <fixture@example.invalid> not-a-date +0000',
			'',
			'Written without a date',
			''
		].join('\n');
		const file = join(await tempDirectory(), 'commit.txt');
		await writeFile(file, text);
		const odd = (await repo.git('hash-object', '-t', 'commit', '-w', '--literally', file)).trim();
		await repo.git('update-ref', 'refs/heads/undated', odd);
		await repo.git('reset', '--quiet', '--hard', odd);
		await repo.write('a.txt', 'a\nb\n');
		await repo.commit('Later');
		const found = await located(repo, (await reviewer()).gitEnv);
		const page = value(await listCommits(found, ref('refs/heads/main'), undefined, undefined));
		expect(page.commits.map((c) => [c.subject, c.committedAt === undefined])).toEqual([
			['Later', false],
			['Written without a date', true],
			['Start', false]
		]);
		// Each row's parent is the row below it: no commit is hidden between two rows.
		expect(page.commits.map((c) => (c.parent.kind === 'commit' ? c.parent.commit : null))).toEqual([
			odd,
			first.commit,
			null
		]);
		const branches = value(await listBranches(found, ''));
		expect(branches.shown.map((b) => [branchName(b.ref), b.committedAt === undefined])).toEqual([
			['main', false],
			['undated', true]
		]);
	});

	it('says plainly when a branch is not there', async () => {
		const repo = await emptyRepo();
		await repo.commit('Start');
		const found = await located(repo, (await reviewer()).gitEnv);
		const missing = await listCommits(found, ref('refs/heads/nope'), undefined, undefined);
		expect(missing.ok ? 'listed' : missing.error.kind).toBe('UnknownRevision');
	});

	it('stops at a shallow clone’s edge, and lists a partial clone’s commits without their sizes', async () => {
		const source = await emptyRepo();
		for (let i = 0; i < 4; i += 1) {
			await source.write('n.txt', `${String(i)}\n`);
			await source.commit(`Commit ${String(i)}`);
		}
		const dir = absolutePath(join(await tempDirectory(), 'shallow'));
		await source.git('clone', '--quiet', '--depth=2', `file://${source.dir}`, dir);
		const who = await reviewer();
		const shallow = value(await locateRepository(dir, { gitEnv: who.gitEnv }));
		const page = value(await listCommits(shallow, ref('refs/heads/main'), undefined, undefined));
		expect(page.commits.map((c) => [c.subject, c.parent.kind, c.size === undefined])).toEqual([
			['Commit 3', 'commit', false],
			['Commit 2', 'not-downloaded', true]
		]);

		const { clone } = await partialClone('blob:none');
		const partial = await located(clone, who.gitEnv);
		const listed = value(
			await readOnly(clone, () =>
				listCommits(partial, ref('refs/heads/feat'), undefined, undefined)
			)
		);
		expect(listed.commits.map((c) => [c.subject, c.size])).toEqual([
			['rename and edit', undefined],
			['base', undefined]
		]);
	});
});

describe('when the repository last fetched', () => {
	it('says nothing with no remote, and that it never fetched when it has no record', async () => {
		const repo = await emptyRepo();
		await repo.commit('Start');
		const who = await reviewer();
		const found = await located(repo, who.gitEnv);
		expect(await lastFetch(found, [], undefined)).toEqual({ kind: 'no-remote' });
		await repo.git('remote', 'add', 'origin', join(repo.dir, 'nowhere'));
		const remotes = value(await remotesOf(found));
		expect(await readOnly(repo, () => lastFetch(found, remotes, undefined))).toEqual({
			kind: 'never',
			remotes: ['origin']
		});
	});

	it('reads the time of FETCH_HEAD, or of the last fetch in a remote branch’s reflog', async () => {
		const { repo } = await shop();
		const found = await located(repo, (await reviewer()).gitEnv);
		const remotes = value(await remotesOf(found));
		const main = ref('refs/remotes/origin/main');
		await rm(join(repo.dir, '.git', 'FETCH_HEAD'));
		// The fetch in the fixture was its git command after the sixth commit.
		expect(await readOnly(repo, () => lastFetch(found, remotes, main))).toEqual({
			kind: 'fetched',
			at: fixtureTime(6),
			remotes
		});
		await repo.git('fetch', '--quiet', 'origin');
		const later = new Date(fixtureTime(100));
		await utimes(join(repo.dir, '.git', 'FETCH_HEAD'), later, later);
		expect(await lastFetch(found, remotes, main)).toEqual({
			kind: 'fetched',
			at: fixtureTime(100),
			remotes
		});
	});
});
