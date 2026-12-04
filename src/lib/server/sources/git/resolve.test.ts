import { describe, expect, it } from 'vitest';
import { parseRevision, type Revision } from '#lib/core/revision.tiny.ts';
import { defineFixture, useFixture } from '../../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../../tests/support/git-source-helpers.ts';
import { reviewer } from '../../../../../tests/support/reviewer-git.ts';
import { locateRepository } from './index.ts';
import { refNamed } from './resolve.ts';

/**
 * main with two commits; `feature`; a branch named by the first commit's
 * short id, at the second; `origin/main` as a remote-tracking branch with no
 * remote; a lightweight tag `v1` and an annotated one `v2`; and `both`, a
 * branch and a tag of the same name.
 */
const named = defineFixture('resolve-ref-named', async (repo) => {
	await repo.write('a.txt', 'one\n');
	await repo.commit('Start');
	await repo.write('a.txt', 'two\n');
	await repo.commit('Change');
	const short = (await repo.git('rev-parse', '--short=7', 'HEAD~1')).trim();
	await repo.git('branch', short, 'HEAD');
	await repo.git('branch', 'feature');
	await repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	await repo.git('tag', 'v1');
	await repo.git('tag', '-a', 'v2', '-m', 'Version 2');
	await repo.git('branch', 'both');
	await repo.git('tag', 'both');
});

function revision(text: string): Revision {
	return value(parseRevision(text));
}

describe('the ref a revision names', () => {
	it('gives the full name of a branch, remote branch or tag, and nothing for anything else', async () => {
		const repo = await useFixture(named);
		const found = value(await locateRepository(repo.dir, { gitEnv: (await reviewer()).gitEnv }));
		const short = (await repo.git('rev-parse', '--short=7', 'main~1')).trim();
		const full = (await repo.git('rev-parse', 'main')).trim();
		const refOf = (text: string) => refNamed(found, revision(text));

		expect(await refOf('feature')).toBe('refs/heads/feature');
		// git prefers a branch to a commit's short id, and so does the name.
		expect(await refOf(short)).toBe(`refs/heads/${short}`);
		expect(await refOf('origin/main')).toBe('refs/remotes/origin/main');
		expect(await refOf('v1')).toBe('refs/tags/v1');
		expect(await refOf('v2')).toBe('refs/tags/v2');
		expect(await refOf('refs/heads/main')).toBe('refs/heads/main');

		for (const text of ['main~1', full, 'HEAD', '@', '@{u}', 'both']) {
			expect(await refOf(text), text).toBeUndefined();
		}
	});
});
