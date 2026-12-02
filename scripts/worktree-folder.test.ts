/**
 * Which builds are made in a linked worktree (`worktree-folder.ts`), with real
 * git and jj: a linked git worktree and a jj workspace other than the first,
 * with or without git beside it, are; a repository's own checkout is not; and
 * a folder neither can say anything of is said to be unknown, not taken for
 * the main checkout in silence.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDirectory } from '../tests/support/fixture-repos.ts';
import { worktreeOf } from './worktree-folder.ts';

/** Runs a command in `cwd`, isolated from the machine's git and jj settings. */
async function inFolder(cwd: string, command: string, ...args: string[]): Promise<void> {
	const settings = join(await tempDirectory(), 'settings');
	await writeFile(settings, '');
	execFileSync(command, args, {
		cwd,
		stdio: 'ignore',
		env: {
			PATH: process.env['PATH'] ?? '',
			HOME: cwd,
			GIT_CONFIG_NOSYSTEM: '1',
			GIT_CONFIG_GLOBAL: settings,
			GIT_AUTHOR_NAME: 'Test',
			GIT_AUTHOR_EMAIL: 'test@example.invalid',
			GIT_COMMITTER_NAME: 'Test',
			GIT_COMMITTER_EMAIL: 'test@example.invalid',
			JJ_CONFIG: settings,
			JJ_USER: 'Test',
			JJ_EMAIL: 'test@example.invalid'
		}
	});
}

describe('a build’s worktree', () => {
	it('is a linked git worktree, by its folder, and not the repository’s own checkout', async () => {
		const top = await tempDirectory();
		const main = join(top, 'main');
		await mkdir(main);
		await inFolder(main, 'git', 'init', '-q');
		await inFolder(main, 'git', 'commit', '-q', '--allow-empty', '-m', 'first');
		await inFolder(main, 'git', 'worktree', 'add', '-q', '--detach', '../My Copy');
		expect(worktreeOf(main)).toEqual({ kind: 'main' });
		expect(worktreeOf(join(top, 'My Copy'))).toEqual({ kind: 'linked', folder: 'My Copy' });
		// A folder inside a checkout is none, not the repository.
		await mkdir(join(main, 'inner'));
		expect(worktreeOf(join(main, 'inner')).kind).toBe('unknown');
	});

	it('is a jj workspace other than the first, without git beside it as with', async () => {
		const top = await tempDirectory();
		await inFolder(top, 'jj', 'git', 'init', '--no-colocate', 'alone');
		await inFolder(join(top, 'alone'), 'jj', 'workspace', 'add', '../alone-ws');
		await inFolder(top, 'jj', 'git', 'init', '--colocate', 'beside');
		await inFolder(join(top, 'beside'), 'jj', 'workspace', 'add', '../beside-ws');
		expect(worktreeOf(join(top, 'alone'))).toEqual({ kind: 'main' });
		expect(worktreeOf(join(top, 'alone-ws'))).toEqual({ kind: 'linked', folder: 'alone-ws' });
		expect(worktreeOf(join(top, 'beside'))).toEqual({ kind: 'main' });
		expect(worktreeOf(join(top, 'beside-ws'))).toEqual({ kind: 'linked', folder: 'beside-ws' });
	});

	it('is unknown, with why, where neither git nor jj can say', async () => {
		const folder = await tempDirectory();
		expect(worktreeOf(folder)).toEqual({
			kind: 'unknown',
			why: `${folder} is not the top of a git repository or a jj workspace`
		});
	});
});
