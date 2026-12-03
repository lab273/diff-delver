import { describe, expect, it } from 'vitest';
import { GITHUB_AUTHOR_LENGTH, gitHubAuthorOf, pullRequestAuthorOf } from './github-author.tiny.ts';
import { parseGitHubOwner } from './github-owner.tiny.ts';

const NAMES = ['octo', 'octo-org', 'octo_org', 'octocat_acme', 'a', 'A1-b2', 'x'.repeat(39)];
const NOT_NAMES = ['', '-octo', '_octo', '_', 'octo.org', 'octo/org', 'x'.repeat(40), 'octo[bot]x'];

describe('a repository’s owner', () => {
	it('is what GitHub allows in an account’s name, and never a [bot]', () => {
		for (const name of NAMES) expect(parseGitHubOwner(name).ok, name).toBe(true);
		for (const name of [...NOT_NAMES, 'dependabot[bot]', 'octo[bot]']) {
			expect(parseGitHubOwner(name), name).toEqual({
				ok: false,
				error: { kind: 'InvalidGitHubOwner', value: name }
			});
		}
	});
});

describe('a pull request’s author', () => {
	it('is whatever login GitHub gives, held to none of an owner’s rules', () => {
		const odd = [
			'octo.org',
			'x'.repeat(40),
			'octo\u202Egro',
			'[bot]',
			'octo[bot][bot]',
			'ö',
			'a b'
		];
		for (const name of [...NAMES, ...odd, 'dependabot[bot]', 'x'.repeat(GITHUB_AUTHOR_LENGTH)]) {
			expect(gitHubAuthorOf(name), name).toBe(name);
		}
	});

	it('is made of any text, cut to its length, and is none when blank', () => {
		expect(gitHubAuthorOf('octo.org')).toBe('octo.org');
		expect(gitHubAuthorOf('😀'.repeat(GITHUB_AUTHOR_LENGTH + 1))).toBe(
			'😀'.repeat(GITHUB_AUTHOR_LENGTH)
		);
		expect(gitHubAuthorOf('a\uD800')).toBe('a\uFFFD');
		expect(gitHubAuthorOf('')).toBeUndefined();
		expect(gitHubAuthorOf(' ')).toBeUndefined();
	});

	it('is read from whatever user GitHub gives, and only null is a deleted account', () => {
		expect(pullRequestAuthorOf({ login: 'octo.org' })).toEqual({
			kind: 'account',
			login: 'octo.org'
		});
		expect(pullRequestAuthorOf(null)).toEqual({ kind: 'deleted' });
		for (const user of [undefined, {}, { login: 5 }, { login: '  ' }, 'octo', 7, []]) {
			expect(pullRequestAuthorOf(user), JSON.stringify(user)).toEqual({ kind: 'unnamed' });
		}
	});
});
