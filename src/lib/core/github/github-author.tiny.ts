import type { Tiny } from '../tiny.ts';

/**
 * The login of the GitHub account that opened a pull request, as GitHub gives
 * it: usually a person's, such as `octo` or an Enterprise Managed User's
 * `octo_acme`, or one GitHub runs itself, such as `dependabot[bot]`, but held
 * to no rule of GitHub's, since a GitHub Enterprise server or a later GitHub
 * may allow others. Text from GitHub, so it is shown with what cannot be seen
 * written out, and it never goes into an address, a command or a title. A
 * repository's owner, which goes into addresses, is a `GitHubOwner`, held to
 * GitHub's rules.
 */
export type GitHubAuthor = Tiny<string, 'GitHubAuthor'>;

/** The most characters of a login kept: far more than any GitHub allows, enough for any sane one. */
export const GITHUB_AUTHOR_LENGTH = 256;

/**
 * Any text as a login, the only way one is made: made well formed and cut to
 * its first `GITHUB_AUTHOR_LENGTH` characters; undefined when it is blank, as
 * a login GitHub left empty.
 */
export function gitHubAuthorOf(value: string): GitHubAuthor | undefined {
	const kept = Array.from(value.toWellFormed()).slice(0, GITHUB_AUTHOR_LENGTH).join('');
	return kept.trim() === '' ? undefined : (kept as GitHubAuthor);
}

/**
 * Who opened a pull request, as GitHub says: an account by its login; an
 * account GitHub gave without a login it could be read by; or, when GitHub
 * gives no account at all, one that has been deleted.
 */
export type PullRequestAuthor =
	| { readonly kind: 'account'; readonly login: GitHubAuthor }
	| { readonly kind: 'unnamed' }
	| { readonly kind: 'deleted' };

/**
 * Who opened a pull request, from the `user` GitHub gives with it, whatever
 * its shape: deleted only when it is null, an account by its login when it has
 * one that is text and not blank, and otherwise unnamed, so no author ever
 * makes GitHub's answer unreadable.
 */
export function pullRequestAuthorOf(user: unknown): PullRequestAuthor {
	if (user === null) return { kind: 'deleted' };
	const login =
		typeof user === 'object' && 'login' in user && typeof user.login === 'string'
			? gitHubAuthorOf(user.login)
			: undefined;
	return login === undefined ? { kind: 'unnamed' } : { kind: 'account', login };
}
