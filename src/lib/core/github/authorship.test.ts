import { describe, expect, it } from 'vitest';
import { authorshipOf } from './authorship.ts';
import { gitHubAuthorOf, type GitHubAuthor } from './github-author.tiny.ts';

function login(text: string): GitHubAuthor {
	const made = gitHubAuthorOf(text);
	if (made === undefined) throw new Error(text);
	return made;
}

describe('whether the person signed in opened the pull request', () => {
	it('is you when the logins match, in any case, and another when they do not', () => {
		const octo = { kind: 'account', login: login('octo') } as const;
		expect(authorshipOf(octo, login('octo'))).toBe('you');
		expect(authorshipOf(octo, login('Octo'))).toBe('you');
		expect(authorshipOf(octo, login('reviewer'))).toBe('another');
	});

	it('is unknown when no one is known to be signed in, or the author has no login', () => {
		expect(authorshipOf({ kind: 'account', login: login('octo') }, undefined)).toBe('unknown');
		expect(authorshipOf({ kind: 'unnamed' }, login('octo'))).toBe('unknown');
	});

	it('is another for a deleted account, which no one is signed in as', () => {
		expect(authorshipOf({ kind: 'deleted' }, login('octo'))).toBe('another');
		expect(authorshipOf({ kind: 'deleted' }, undefined)).toBe('another');
	});
});
