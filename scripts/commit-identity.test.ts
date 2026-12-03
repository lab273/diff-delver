/**
 * The check of who made the commits about to be pushed (`commit-identity.ts`,
 * `pnpm push:check`), against real repositories: commits by addresses on the
 * allow-list pass, the others are named by id and subject, never by address,
 * and with no origin/main there is nothing to measure from.
 */
import { execFile, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { emptyRepo, tempDirectory } from '../tests/support/fixture-repos.ts';
import type { GitRepo } from '../tests/support/git-repo.ts';
import { checkCommitIdentities, flaggedIn, hideAddresses } from './commit-identity.ts';
import { AGENT_EMAIL } from './issue-tracker-identity.ts';

const run = promisify(execFile);
const SCRIPT = join(import.meta.dirname, 'push-check.ts');
const SOMEONE = 'someone@example.com';
const OTHER = 'other.person@example.org';

/** Commits an empty change in `repo` with the given author and committer addresses. */
function commitAs(
	repo: GitRepo,
	subject: string,
	author: string,
	committer: string,
	...options: string[]
): string {
	const env = {
		PATH: process.env['PATH'] ?? '',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_AUTHOR_NAME: 'Author',
		GIT_AUTHOR_EMAIL: author,
		GIT_COMMITTER_NAME: 'Committer',
		GIT_COMMITTER_EMAIL: committer
	};
	execFileSync(
		'git',
		['commit', '--quiet', '--allow-empty', '--no-verify', ...options, '-m', subject],
		{
			cwd: repo.dir,
			env
		}
	);
	return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo.dir, env })
		.toString()
		.trim();
}

/** Runs `pnpm push:check` in the repository, as a person would. */
async function pushCheck(
	repo: GitRepo,
	...args: string[]
): Promise<{ code: number; output: string }> {
	try {
		const { stdout, stderr } = await run(process.execPath, [SCRIPT, ...args], { cwd: repo.dir });
		return { code: 0, output: stdout + stderr };
	} catch (error) {
		const failed = error instanceof Error ? error : new Error(String(error));
		const field = (key: string): unknown => (key in failed ? Reflect.get(failed, key) : undefined);
		const code = field('code');
		return {
			code: typeof code === 'number' ? code : -1,
			output: `${String(field('stdout'))}${String(field('stderr'))}`
		};
	}
}

/** A repository whose origin/main is at one agent commit. */
async function pushedRepo(): Promise<GitRepo> {
	const repo = await emptyRepo();
	commitAs(repo, 'Already pushed', SOMEONE, SOMEONE);
	await repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	return repo;
}

describe('commit identities before a push', () => {
	it('names each commit by someone not on the allow-list, as author, committer or both', async () => {
		const repo = await pushedRepo();
		commitAs(repo, 'By the agent', AGENT_EMAIL, AGENT_EMAIL);
		commitAs(repo, 'By the agent, any case', AGENT_EMAIL.toUpperCase(), AGENT_EMAIL);
		const authored = commitAs(repo, 'Written by someone', SOMEONE, AGENT_EMAIL);
		const committed = commitAs(repo, 'Committed by someone', AGENT_EMAIL, OTHER);
		const both = commitAs(repo, `Both, mailed to ${OTHER}`, SOMEONE, SOMEONE);

		expect(checkCommitIdentities(repo.dir)).toEqual({
			kind: 'checked',
			flagged: [
				{ shortId: both, subject: 'Both, mailed to <address>', who: 'author and committer' },
				{ shortId: committed, subject: 'Committed by someone', who: 'committer' },
				{ shortId: authored, subject: 'Written by someone', who: 'author' }
			]
		});

		const { code, output } = await pushCheck(repo);
		expect(code).toBe(1);
		expect(output).toContain(`${authored} Written by someone (author: an address not on`);
		expect(output).toContain(both);
		expect(output).not.toContain(SOMEONE);
		expect(output).not.toContain(OTHER);
		expect(output).not.toContain('example.');
	});

	it('passes when every commit not on origin/main is by an address on the allow-list', async () => {
		const repo = await pushedRepo();
		commitAs(repo, 'By the agent', AGENT_EMAIL, AGENT_EMAIL);
		expect(checkCommitIdentities(repo.dir)).toEqual({ kind: 'checked', flagged: [] });
		expect((await pushCheck(repo)).code).toBe(0);
	});

	it('checks a local main as well as HEAD, as jj’s bookmark is in a colocated repository', async () => {
		const repo = await pushedRepo();
		const onMain = commitAs(repo, 'On main', SOMEONE, SOMEONE);
		await repo.git('checkout', '--quiet', '-b', 'side', 'origin/main');
		commitAs(repo, 'On the side', AGENT_EMAIL, AGENT_EMAIL);
		const check = checkCommitIdentities(repo.dir);
		expect(check.kind === 'checked' ? check.flagged.map((c) => c.shortId) : check).toEqual([
			onMain
		]);
	});

	it('says there is nothing to measure from without origin/main, and checks a range given', async () => {
		const repo = await emptyRepo();
		const first = commitAs(repo, 'First', SOMEONE, SOMEONE);
		const second = commitAs(repo, 'Second', SOMEONE, SOMEONE);
		commitAs(repo, 'Third', AGENT_EMAIL, AGENT_EMAIL);

		expect(checkCommitIdentities(repo.dir)).toEqual({ kind: 'no-upstream' });
		const none = await pushCheck(repo);
		expect(none.code).toBe(2);
		expect(none.output).toContain('There is no origin/main');

		const range = checkCommitIdentities(repo.dir, [`${first}..HEAD`]);
		expect(range.kind === 'checked' ? range.flagged.map((c) => c.shortId) : range).toEqual([
			second
		]);
		const listed = await pushCheck(repo, 'HEAD', '--not', first);
		expect(listed.code).toBe(1);
		expect(listed.output).toContain(second);
		expect(listed.output).not.toContain(first);
		expect(listed.output).not.toContain(SOMEONE);
	});

	it('never names a signer, whatever the repository says to show of signatures', async () => {
		const repo = await pushedRepo();
		const keys = await tempDirectory();
		const key = join(keys, 'key');
		execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', SOMEONE, '-f', key]);
		const publicKey = execFileSync('ssh-keygen', ['-y', '-f', key]).toString().trim();
		const signers = join(keys, 'allowed-signers');
		writeFileSync(signers, `${SOMEONE} ${publicKey}\n`);
		await repo.git('config', 'gpg.format', 'ssh');
		await repo.git('config', 'user.signingKey', key);
		await repo.git('config', 'gpg.ssh.allowedSignersFile', signers);
		await repo.git('config', 'log.showSignature', 'true');
		const signed = commitAs(repo, 'Signed by someone', SOMEONE, SOMEONE, '-S');

		const { code, output } = await pushCheck(repo);
		expect(code).toBe(1);
		expect(output).toContain(`${signed} Signed by someone`);
		expect(output).not.toContain('example.');
	});

	it('refuses an option, and says when git cannot read a revision', async () => {
		const repo = await pushedRepo();
		expect(checkCommitIdentities(repo.dir, ['--output=x'])).toMatchObject({ kind: 'failed' });
		expect(checkCommitIdentities(repo.dir, ['HEAD', '--not', '--remotes'])).toEqual({
			kind: 'checked',
			flagged: []
		});
		const unknown = await pushCheck(repo, 'no-such-branch');
		expect(unknown.code).toBe(2);
		expect(unknown.output).toContain('Could not check the commits');
	});
});

describe('reading git’s log', () => {
	it('reads four NUL-ended fields to a commit, and nothing from nothing', () => {
		expect(flaggedIn('')).toEqual([]);
		expect(
			flaggedIn(
				`abc1234\0${AGENT_EMAIL}\0${AGENT_EMAIL}\0Fine\0def5678\0${SOMEONE}\0${AGENT_EMAIL}\0Not\0`
			)
		).toEqual([{ shortId: 'def5678', subject: 'Not', who: 'author' }]);
	});

	it('takes only the id that ends a field git put more before', () => {
		expect(
			flaggedIn(`Good signature for ${SOMEONE}\nabc1234\0${SOMEONE}\0${SOMEONE}\0Subject\0`)
		).toEqual([{ shortId: 'abc1234', subject: 'Subject', who: 'author and committer' }]);
		expect(flaggedIn(`by ${SOMEONE}\0${SOMEONE}\0${SOMEONE}\0Subject\0`)).toEqual([
			{ shortId: 'by <address>', subject: 'Subject', who: 'author and committer' }
		]);
	});

	it('hides addresses not on the allow-list and keeps those on it', () => {
		expect(hideAddresses(`From ${SOMEONE} and ${AGENT_EMAIL}`)).toBe(
			`From <address> and ${AGENT_EMAIL}`
		);
	});
});
